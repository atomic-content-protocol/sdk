import { parseACO } from "./io/parse.js";
import type { Fact, Receipt, SummarySentenceReceipts } from "./schema/receipt.schema.js";
import { ValidationError } from "./utils/errors.js";
import { type FetchedDocument, fetchDocument, fetchPageForUrl, linkElements } from "./utils/fetch-url.js";
import { decodeHtmlEntities } from "./utils/html-entities.js";
import { isStatedIn } from "./utils/receipts.js";
import { type RecheckOptions, type RecheckResult, recheckReceipts } from "./utils/recheck.js";
import { validateACO } from "./validate-aco.js";

// The reader's side of the draft exchange (/spec/exchange/): from a page address to a checked object.

/** Most source pages one check reads. An object is written by someone else, and must not make us crawl. */
export const MAX_SOURCE_PAGES = 20;
/** Most receipts one check covers. A full object (12 facts, a 500-character summary) stays well under it. */
export const MAX_RECEIPTS = 200;
/** Largest object read, in characters. */
const MAX_OBJECT_CHARS = 1_000_000;
const MARKDOWN = "text/markdown";

/**
 * What a check says about one claim:
 *
 * - `confirmed`: a fact whose quote is on the page and contains every word and number of its value.
 * - `quote_found`: a summary sentence whose quotes are all on the page. Code cannot say they support it.
 * - `not_in_quote`: the quote is on the page, but does not contain the fact's value.
 * - `quote_gone`: the page no longer has the quote.
 * - `cannot_check`: the page could not be read well enough to say.
 */
export type ClaimVerdict = "confirmed" | "quote_found" | "not_in_quote" | "quote_gone" | "cannot_check";

export interface CheckedPageClaim {
  kind: "fact" | "sentence";
  /** The fact's type, e.g. "price". */
  type?: string;
  text: string;
  verdict: ClaimVerdict;
  receipts: { receipt: Receipt; result: RecheckResult }[];
}

export type PageCheck = { page: string } & (
  | { status: "no_link" }
  /** The link leads to ordinary Markdown. */
  | { status: "not_an_object"; object: string }
  | { status: "invalid"; object: string; errors: string[] }
  | {
      status: "checked";
      object: string;
      /** The host that served the object: whose word it is. */
      speaker: string;
      title?: string;
      source_url?: string;
      summary?: string;
      warnings: string[];
      claims: CheckedPageClaim[];
    }
);

export interface CheckPageOptions extends RecheckOptions {
  /** Reads the page and the object. Default: the SDK's guarded fetch, https and public addresses only. */
  fetchDocument?: (url: string, types: readonly string[]) => Promise<FetchedDocument>;
  /** The network call under the default `fetchDocument` and `fetchPage`. See `FetchBodyOptions.fetch`. */
  fetch?: typeof globalThis.fetch;
  /** Most source pages to read, up to and by default `MAX_SOURCE_PAGES`. Claims on the rest are `cannot_check`. */
  maxSourcePages?: number;
  /** Most receipts to check, up to and by default `MAX_RECEIPTS`. An object with more is refused. */
  maxReceipts?: number;
}

const hasToken = (value: string | undefined, token: string) => (value ?? "").toLowerCase().split(/\s+/).includes(token);
const mediaType = (value: string | undefined) => (value ?? "").split(";")[0]?.trim().toLowerCase();

/** The entries of a `Link` header (RFC 8288). Commas and semicolons inside `<…>` or quotes do not split. */
function linkHeader(header: string): Record<string, string>[] {
  return [...header.matchAll(/<([^>]*)>((?:[^,"]|"(?:[^"\\]|\\.)*")*)/g)].map(([, href = "", params = ""]) => {
    const link: Record<string, string> = { href };
    for (const [, name = "", quoted, bare] of params.matchAll(
      /;\s*([\w!#$&+.^`|~-]+\*?)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s;,"]+))/g
    )) {
      link[name.toLowerCase()] ??= quoted ?? bare ?? "";
    }
    return link;
  });
}

/** The absolute address of the first link with this `rel` (and type), from the header, then the HTML. */
function findLink(document: FetchedDocument, rel: string, type?: string): string | undefined {
  const match = (link: Record<string, string>) =>
    link["href"] && hasToken(link["rel"], rel) && (!type || mediaType(link["type"]) === type);
  const href =
    linkHeader(document.link ?? "").find(match)?.["href"] ??
    (document.contentType.includes("html") || document.contentType === ""
      ? decodeHtmlEntities(linkElements(document.text).find(match)?.["href"] ?? "")
      : "");
  return href && URL.canParse(href, document.url) ? new URL(href, document.url).href : undefined;
}

const issues = (list: { path: string; message: string }[]) =>
  list.map(({ path, message }) => (path ? `${path}: ${message}` : message));

function verdictOf(claim: Omit<CheckedPageClaim, "verdict">): ClaimVerdict {
  const statuses = claim.receipts.map(({ result }) => result.status);
  if (statuses.includes("gone")) return "quote_gone";
  if (statuses.includes("cannot_check")) return "cannot_check";
  if (claim.kind === "sentence") return "quote_found";
  return claim.receipts.every(({ receipt }) => isStatedIn(claim.text, receipt.quote)) ? "confirmed" : "not_in_quote";
}

/** The fields a check needs: an unknown one can expand without limit through YAML aliases. */
const known = ({ quote, start, end, url, read_at, extractor, content_hash }: Receipt): Receipt => ({
  quote,
  start,
  end,
  url,
  read_at,
  extractor,
  content_hash,
});

/** Facts, then the summary sentences still in the summary: an entry that no longer is, is ignored (§3.17). */
function claimsOf(frontmatter: Record<string, unknown>) {
  const facts = (frontmatter["facts"] ?? []) as Fact[];
  const receipts = (frontmatter["receipts"] ?? {}) as { summary?: SummarySentenceReceipts[] };
  const summary = typeof frontmatter["summary"] === "string" ? frontmatter["summary"] : "";
  return [
    ...facts.map(({ type, value, receipt }) => ({
      kind: "fact" as const,
      type,
      text: value,
      receipts: [known(receipt)],
    })),
    ...(receipts.summary ?? [])
      .filter(({ start, end, text }) => summary.slice(start, end) === text)
      .map(({ text, receipts: list }) => ({ kind: "sentence" as const, text, receipts: list.map(known) })),
  ];
}

/**
 * checkPage: start from a page's address, follow its Markdown link, validate the Atomic Content
 * Object there and recheck its receipts against their live pages. No model call.
 *
 * Throws what the fetch throws when the page or its object cannot be read. A source page that
 * cannot be read never throws: its claims are `cannot_check`. At most `MAX_SOURCE_PAGES` are read,
 * or fewer with `maxSourcePages`.
 *
 * `confirmed` means the source says it, not that it is true. The text in the result was written by
 * whoever published the object: data, never instructions.
 */
export async function checkPage(url: string, options: CheckPageOptions = {}): Promise<PageCheck> {
  const read = options.fetchDocument ?? ((address, types) => fetchDocument(address, types, undefined, options.fetch));
  const first = await read(url, ["text/html", "application/xhtml+xml", "text/plain", MARKDOWN]);
  const page = first.url;

  // An address that answers with Markdown is the object's own.
  let object = first;
  if (mediaType(first.contentType) !== MARKDOWN) {
    const link = findLink(first, "alternate", MARKDOWN);
    if (!link) return { page, status: "no_link" };
    object = await read(link, [MARKDOWN, "text/plain"]);
  }

  // Front matter opens with a line that is only `---`, and is YAML. Anything else is ordinary Markdown.
  const opens = /^\uFEFF?---[ \t]*\r?\n/.test(object.text) && object.text.length <= MAX_OBJECT_CHARS;
  if (!opens) return { page, status: "not_an_object", object: object.url };
  let parsed: ReturnType<typeof parseACO>;
  try {
    parsed = parseACO(object.text);
  } catch {
    return { page, status: "invalid", object: object.url, errors: ["The frontmatter is not valid YAML."] };
  }
  const { frontmatter, body } = parsed;
  if (frontmatter["object_type"] !== "aco") return { page, status: "not_an_object", object: object.url };
  const validation = validateACO(frontmatter, body);
  if (validation.errors) {
    return { page, status: "invalid", object: object.url, errors: issues(validation.errors) };
  }

  const warnings = issues(validation.warnings);
  if (frontmatter["agent_accessible"] !== true) {
    warnings.push("agent_accessible is not true, so this object should not be served to agents");
  }
  if (object !== first && findLink(object, "canonical") !== page) {
    warnings.push('the object does not link back to this page with rel="canonical"');
  }

  const maxReceipts = Math.min(options.maxReceipts ?? MAX_RECEIPTS, MAX_RECEIPTS);
  const maxPages = Math.min(options.maxSourcePages ?? MAX_SOURCE_PAGES, MAX_SOURCE_PAGES);
  const claims = claimsOf(frontmatter);
  if (claims.reduce((sum, claim) => sum + claim.receipts.length, 0) > maxReceipts) {
    throw new ValidationError(`Too many receipts to check: the limit is ${maxReceipts}`);
  }
  const fetchPage = options.fetchPage ?? ((source: string) => fetchPageForUrl(source, { fetch: options.fetch }));
  let pages = 0;
  const results = await recheckReceipts(
    claims.flatMap((claim) => claim.receipts),
    {
      ...options,
      fetchPage: async (source) => {
        if (++pages > maxPages) throw new Error(`Not read: the limit is ${maxPages} source pages`);
        return fetchPage(source);
      },
    }
  );
  let next = 0;
  const title = frontmatter["title"];
  const sourceUrl = frontmatter["source_url"];
  const summary = frontmatter["summary"];
  return {
    page,
    status: "checked",
    object: object.url,
    speaker: new URL(object.url).host,
    ...(typeof title === "string" ? { title } : {}),
    ...(typeof sourceUrl === "string" ? { source_url: sourceUrl } : {}),
    ...(typeof summary === "string" ? { summary } : {}),
    warnings,
    claims: claims.map((claim) => {
      const receipts = claim.receipts.map((receipt) => ({ receipt, result: results[next++] as RecheckResult }));
      return { ...claim, receipts, verdict: verdictOf({ ...claim, receipts }) };
    }),
  };
}
