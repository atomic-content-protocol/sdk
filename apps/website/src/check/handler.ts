// POST /api/check: find the Atomic Content Object of a web page, or take a pasted one, and recheck its
// quotes against their live pages. The answer is JSON. It holds what the object says, never the text of
// a page or the HTML around it.
import {
  approximateTokenCount,
  checkPage,
  extractPageFromHtml,
  isExtractionTooThin,
  type Receipt,
  type RecheckResult,
  recheckReceipts,
  ValidationError,
} from "@atomic-content-protocol/core";
import {
  type CheckInput,
  type CheckResponse,
  checkedClaims,
  factsFirst,
  InputError,
  MAX_INPUT_CHARS,
  MAX_QUOTES,
  pagesOf,
  parseJson,
  quotesOf,
  readInput,
} from "./claims.ts";
import { PageError, type SafeFetchOptions, safeFetch } from "./safe-fetch.ts";

/** Most distinct source pages one request reads. An address adds two reads: the page and its object. */
export const MAX_PAGES = 5;
/** Time for the whole request. The function's maxDuration in vercel.json is a little longer. */
const REQUEST_TIMEOUT_MS = 20_000;
const CARD_HOST = "https://stacklist.com";
const CARD_HOSTS = new Set(["stacklist.com", "www.stacklist.com"]);
/** How to publish an object, for a page that has none. */
export const HELP_URL = "https://www.atomiccontentprotocol.org/getting-started/publish/";
/** Most validation errors, and characters of each, in an answer: the object's author decides how many there are. */
const MAX_DETAILS = 5;
const MAX_DETAIL_CHARS = 200;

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

/** The Stacklist page of a card link, or of the link of its .md or .json copy, on any host. */
export function cardPage(link: string): string | undefined {
  const path = URL.canParse(link) ? new URL(link).pathname : "";
  const id = /\/card\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\.md|\.json)?\/?$/i.exec(path)?.[1];
  return id && `${CARD_HOST}/card/${id.toLowerCase()}`;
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

/** Reads source pages for a recheck, and keeps what the answer says about them. */
function sourceReader(options: SafeFetchOptions) {
  const failures = new Map<string, string>();
  const read: { html: string; text: string }[] = [];
  const fetchPage = async (url: string) => {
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
  };
  return { failures, read, fetchPage };
}

function respond(
  input: CheckInput,
  results: readonly RecheckResult[],
  { failures, read }: ReturnType<typeof sourceReader>,
  from: Partial<CheckResponse> = {}
): CheckResponse {
  const text = factsFirst(input);
  // The `approximate` of core's computeTokenCounts, without its optional tokenizer: that one takes
  // minutes on a hostile page (one letter repeated), which would let one request hold the function.
  const total = (values: string[]) =>
    values.length > 0 ? values.reduce((sum, value) => sum + approximateTokenCount(value), 0) : null;
  return {
    ...(input.title ? { title: input.title } : {}),
    ...from,
    // Core's own detail is not passed on: only fixed messages reach the answer.
    claims: checkedClaims(input.claims, results, (ref, result) =>
      result.status === "cannot_check" && result.reason === "fetch_failed"
        ? (failures.get(ref.receipt.url) ?? `Not read: at most ${MAX_PAGES} source pages are read in one check.`)
        : undefined
    ),
    unbacked: input.unbacked,
    pages: { read: read.length, total: pagesOf(quotesOf(input.claims)).length },
    tokens: {
      html: total(read.map((page) => page.html)),
      markdown: total(read.map((page) => page.text)),
      facts_first: approximateTokenCount(text),
    },
    facts_first: text,
  };
}

/** Check a pasted object. */
async function checkObject(aco: unknown, options: SafeFetchOptions): Promise<CheckResponse> {
  const input = readInput(aco);
  const refs = quotesOf(input.claims);
  const urls = pagesOf(refs);
  if (urls.length > MAX_PAGES)
    throw new InputError(`These quotes come from ${urls.length} pages: the limit is ${MAX_PAGES}.`);
  const sources = sourceReader(options);
  const results = await recheckReceipts(
    refs.map((ref) => ref.receipt),
    { fetchPage: sources.fetchPage }
  );
  return respond(input, results, sources);
}

/** Check the object a page links to. Core follows the exchange rules; every read goes through `safeFetch`. */
async function checkAddress(address: string, options: SafeFetchOptions): Promise<CheckResponse> {
  const sources = sourceReader(options);
  let page: string | undefined;
  const found = await checkPage(address, {
    maxSourcePages: MAX_PAGES,
    maxReceipts: MAX_QUOTES,
    fetchPage: sources.fetchPage,
    fetchDocument: async (url, types) => {
      try {
        const document = await safeFetch(url, { ...options, types });
        page ??= document.url;
        return document;
      } catch (err: unknown) {
        if (!(err instanceof PageError)) throw err;
        if (page === undefined) throw new InputError(err.message, { reason: "unreadable" });
        const message = `This page links to an Atomic Content Object, but it could not be read. ${err.message}`;
        throw new InputError(message, { reason: "unreadable", page, help: HELP_URL });
      }
    },
  }).catch((err: unknown) => {
    if (err instanceof ValidationError) throw new InputError(`Too many quotes: the limit is ${MAX_QUOTES}.`);
    throw err;
  });

  if (found.status === "no_link") {
    throw new InputError("This page does not link to an Atomic Content Object, so there is nothing to check.", {
      reason: "no_object",
      page: found.page,
      help: HELP_URL,
    });
  }
  const at = { page: found.page, object: found.object, help: HELP_URL };
  if (found.status === "not_an_object") {
    throw new InputError("This page links to ordinary Markdown, not to an Atomic Content Object.", {
      reason: "not_an_object",
      ...at,
    });
  }
  if (found.status === "invalid") {
    throw new InputError("This page links to an Atomic Content Object that is not valid.", {
      reason: "invalid_object",
      ...at,
      details: found.errors.slice(0, MAX_DETAILS).map((error) => error.slice(0, MAX_DETAIL_CHARS)),
    });
  }
  if (found.claims.length === 0) {
    throw new InputError("This page's Atomic Content Object is valid, but gives no source quotes to check.", {
      reason: "no_quotes",
      ...at,
    });
  }

  // Core's claims in the shape of a pasted object, so both inputs give the same answer.
  const results = new Map<Receipt, RecheckResult>();
  const receiptsOf = (claim: (typeof found.claims)[number]) =>
    claim.receipts.map(({ receipt, result }) => {
      results.set(receipt, result);
      return receipt;
    });
  const input = readInput({
    title: found.title,
    source_url: found.source_url,
    summary: found.summary,
    facts: found.claims
      .filter((claim) => claim.kind === "fact")
      .map((claim) => ({ type: claim.type, value: claim.text, receipt: receiptsOf(claim)[0] })),
    receipts: {
      summary: found.claims
        .filter((claim) => claim.kind === "sentence")
        .map((claim) => ({ text: claim.text, receipts: receiptsOf(claim) })),
    },
  });
  return respond(
    input,
    quotesOf(input.claims).map((ref) => results.get(ref.receipt) as RecheckResult),
    sources,
    {
      page: found.page,
      object: found.object,
      speaker: found.speaker,
      ...(found.source_url ? { source_url: found.source_url } : {}),
      warnings: found.warnings.slice(0, MAX_DETAILS).map((warning) => warning.slice(0, MAX_DETAIL_CHARS)),
    }
  );
}

const noObject = (err: unknown): err is InputError =>
  err instanceof InputError && (err.problem.reason === "no_object" || err.problem.reason === "unreadable");

/** Any page's address. A Stacklist card's link, or its .md or .json copy, means the card's own page. */
async function checkLink(link: string, options: SafeFetchOptions): Promise<CheckResponse> {
  const card = cardPage(link);
  if (!card) return checkAddress(link, options);
  const readCard = async () => ({ ...(await checkAddress(card, options)), card_url: card });
  if (CARD_HOSTS.has(new URL(link).hostname)) {
    return readCard().catch((err: unknown) => {
      throw noObject(err) ? new InputError("This card could not be read. It may be private or deleted.") : err;
    });
  }
  // A card can be shown on its owner's domain. That page is asked first: another site can use the same path.
  return checkAddress(link, options).catch((err: unknown) => {
    if (!noObject(err)) throw err;
    return readCard().catch(() => {
      throw err;
    });
  });
}

async function check(request: Request, options: SafeFetchOptions): Promise<CheckResponse> {
  const body = parseJson(await readBody(request)) as { url?: unknown; aco?: unknown } | null;
  if (typeof body?.url === "string") return checkLink(body.url.trim(), options);
  if (body?.aco === undefined) throw new InputError('Send {"url": "<page address>"} or {"aco": {...}}.');
  return checkObject(body.aco, options);
}

/** `transport` and `timeoutMs` are for tests; the deployed function passes the request only. */
export async function handleCheck(
  request: Request,
  transport: SafeFetchOptions = {},
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<Response> {
  if (request.method !== "POST") return json(405, { error: "Use POST with a JSON body." }, { Allow: "POST" });
  // A JSON content type makes a browser ask first (CORS), and we never allow another site.
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) {
    return json(415, { error: "Send the body as application/json." });
  }
  try {
    return json(200, await check(request, { ...transport, signal: AbortSignal.timeout(timeoutMs) }));
  } catch (err: unknown) {
    if (err instanceof InputError) return json(400, { error: err.message, ...err.problem });
    console.error("check failed", err);
    return json(500, { error: "Something went wrong. Please try again." });
  }
}
