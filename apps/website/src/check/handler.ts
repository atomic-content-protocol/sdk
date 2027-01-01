// POST /api/check: recheck the quotes of a public Stacklist card, or of a pasted ACO, against their
// live pages. The answer is JSON and never contains text from a fetched page.
import {
  approximateTokenCount,
  extractPageFromHtml,
  isExtractionTooThin,
  recheckReceipts,
} from "@atomic-content-protocol/core";
import {
  type CheckResponse,
  checkedClaims,
  factsFirst,
  InputError,
  MAX_INPUT_CHARS,
  pagesOf,
  parseJson,
  quotesOf,
  readInput,
} from "./claims.ts";
import { PageError, type SafeFetchOptions, safeFetch } from "./safe-fetch.ts";

/** Most distinct pages one request reads. */
export const MAX_PAGES = 5;
/** Time for the whole request. The function's maxDuration in vercel.json is a little longer. */
const REQUEST_TIMEOUT_MS = 20_000;
const CARD_HOST = "https://stacklist.com";

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      ...headers,
    },
  });

/**
 * The card id in a card link, or in the link of its .md or .json copy. Only the id is used: the card
 * is always read from stacklist.com, so a card on a client's own domain works and no other host is asked.
 */
export function cardIdFrom(link: string): string {
  const path = URL.canParse(link) ? new URL(link).pathname : "";
  const id = /\/card\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\.md|\.json)?\/?$/i.exec(path)?.[1];
  if (!id)
    throw new InputError("This is not a Stacklist card link. It looks like https://stacklist.com/card/ and an id.");
  return id.toLowerCase();
}

/** The request body, refused as soon as it passes the cap. */
async function readBody(request: Request): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length > MAX_INPUT_CHARS) throw new InputError("This JSON is too large to check.");
  }
  return text + decoder.decode();
}

async function readCard(link: string, options: SafeFetchOptions) {
  const id = cardIdFrom(link);
  try {
    const { text } = await safeFetch(`${CARD_HOST}/api/public/card/${id}.json`, {
      ...options,
      types: ["application/json"],
    });
    return { value: parseJson(text), cardUrl: `${CARD_HOST}/card/${id}` };
  } catch (err: unknown) {
    if (err instanceof PageError) throw new InputError("This card could not be read. It may be private or deleted.");
    throw err;
  }
}

async function check(request: Request, options: SafeFetchOptions): Promise<CheckResponse> {
  const body = parseJson(await readBody(request)) as { url?: unknown; aco?: unknown } | null;
  const card = typeof body?.url === "string" ? await readCard(body.url, options) : undefined;
  if (!card && body?.aco === undefined) throw new InputError('Send {"url": "<card link>"} or {"aco": {...}}.');
  const input = readInput(card ? card.value : body?.aco);

  const refs = quotesOf(input.claims);
  const urls = pagesOf(refs);
  if (urls.length > MAX_PAGES)
    throw new InputError(`These quotes come from ${urls.length} pages: the limit is ${MAX_PAGES}.`);

  const failures = new Map<string, string>();
  const read: { html: string; text: string }[] = [];
  const results = await recheckReceipts(
    refs.map((ref) => ref.receipt),
    {
      fetchPage: async (url) => {
        try {
          const { text: html, url: finalUrl } = await safeFetch(url, options);
          const page = extractPageFromHtml(html, finalUrl);
          // A shell or a block page is not the content, so it does not count as a page read.
          if (!isExtractionTooThin(page.text, page.title)) read.push({ html, text: page.text });
          return page;
        } catch (err: unknown) {
          failures.set(url, err instanceof PageError ? err.message : "The page could not be read.");
          throw err;
        }
      },
    }
  );

  const text = factsFirst(input);
  // The `approximate` of core's computeTokenCounts, without its optional tokenizer: that one takes
  // minutes on a hostile page (one letter repeated), which would let one request hold the function.
  const total = (values: string[]) =>
    values.length > 0 ? values.reduce((sum, value) => sum + approximateTokenCount(value), 0) : null;
  return {
    ...(input.title ? { title: input.title } : {}),
    ...(card ? { card_url: card.cardUrl } : {}),
    // Core's own detail is not passed on: only the fixed messages above reach the answer.
    claims: checkedClaims(input.claims, results, (ref, result) =>
      result.status === "cannot_check" && result.reason === "fetch_failed" ? failures.get(ref.receipt.url) : undefined
    ),
    unbacked: input.unbacked,
    pages: { read: read.length, total: urls.length },
    tokens: {
      html: total(read.map((page) => page.html)),
      markdown: total(read.map((page) => page.text)),
      facts_first: approximateTokenCount(text),
    },
    facts_first: text,
  };
}

/** `transport` is for tests; the deployed function passes the request only. */
export async function handleCheck(request: Request, transport: SafeFetchOptions = {}): Promise<Response> {
  if (request.method !== "POST") return json(405, { error: "Use POST with a JSON body." }, { Allow: "POST" });
  // A JSON content type makes a browser ask first (CORS), and we never allow another site.
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) {
    return json(415, { error: "Send the body as application/json." });
  }
  try {
    return json(200, await check(request, { ...transport, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
  } catch (err: unknown) {
    if (err instanceof InputError) return json(400, { error: err.message });
    console.error("check failed", err);
    return json(500, { error: "Something went wrong. Please try again." });
  }
}
