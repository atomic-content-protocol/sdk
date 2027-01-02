import { type Receipt, ReceiptSchema } from "../schema/receipt.schema.js";
import { type FetchedPage, fetchPageForUrl, isExtractionTooThin } from "./fetch-url.js";
import { computeContentHash, normalizeBody } from "./hash.js";
import { type SnapIndex, verifyReceipt } from "./receipts.js";
import { EXTRACTOR_VERSION, FALLBACK_EXTRACTOR_VERSION, SPACED_EXTRACTOR } from "./version.js";

// ---------------------------------------------------------------------------
// Live recheck (§3.17): is a receipt's quote still on the page? No model call.
// ---------------------------------------------------------------------------

/** Pages `recheckReceipts` reads at the same time unless told otherwise. */
const DEFAULT_CONCURRENCY = 4;

/**
 * Why a receipt could not be checked:
 *
 * - `malformed`: the receipt does not pass `ReceiptSchema`.
 * - `fetch_failed`: the page could not be read (network, HTTP status, SSRF guard).
 * - `blocked_or_thin`: the page was read but is too thin to judge (`isExtractionTooThin`).
 * - `truncated`: the quote was not found, and part of the page was not read.
 * - `extractor_changed`: the quote was not found, in text from another extractor.
 */
export type RecheckReason = "malformed" | "fetch_failed" | "blocked_or_thin" | "truncated" | "extractor_changed";

/** The outcome of a recheck (`RecheckStatus`). Offsets are in the normalised text read now. */
export type RecheckResult =
  | { status: "verified"; start: number; end: number }
  | { status: "still_stated"; start: number; end: number }
  | { status: "gone" }
  | { status: "cannot_check"; reason: RecheckReason; detail?: string };

export interface RecheckSource {
  /** The page text read now, or an index made from it with `indexSource`. */
  text: string | SnapIndex;
  /** How that text was extracted: `EXTRACTOR_VERSION` or `FALLBACK_EXTRACTOR_VERSION`. */
  extractor: string;
  /** The page title, when known: text that is only the title, repeated, is too thin. */
  title?: string;
  /** True when `text` is not the whole page (`FetchedPage.truncated`): a missing quote is then never `gone`. */
  truncated?: boolean;
}

export interface RecheckOptions {
  /**
   * Reads a page. Default `fetchPageForUrl`. One that extracts text itself sets `fetchedWith`
   * to `"fallback"` for a browser's text, and `truncated` when it cuts the page.
   */
  fetchPage?: (url: string) => Promise<FetchedPage>;
  /** Pages read at the same time, a positive integer. Default 4. */
  concurrency?: number;
}

const cannotCheck = (reason: RecheckReason, detail?: string): RecheckResult => ({
  status: "cannot_check",
  reason,
  ...(detail ? { detail } : {}),
});

/** Normalised text and its hash, without the n-grams `indexSource` builds for snapping. */
function hashed(text: string): SnapIndex {
  const normalised = normalizeBody(text);
  return { text: normalised, contentHash: computeContentHash(normalised) };
}

/** Text ending, or starting, inside a number: a digit, then perhaps a separator ("1,140", "2.5", "1'140"). */
const NUMBER_BEFORE = /\p{Nd}[.,'\u2019]?$/u;
const NUMBER_AFTER = /^[.,'\u2019]?\p{Nd}/u;
const STARTS_WITH_DIGIT = /^\p{Nd}/u;
const ENDS_WITH_DIGIT = /\p{Nd}$/u;

/** True when `text.slice(at, end)` does not cut a number in half: "$140 per night" does not state "40 per night". */
function isWhole(text: string, at: number, end: number): boolean {
  const found = text.slice(at, end);
  return (
    !(STARTS_WITH_DIGIT.test(found) && NUMBER_BEFORE.test(text.slice(Math.max(0, at - 2), at))) &&
    !(ENDS_WITH_DIGIT.test(found) && NUMBER_AFTER.test(text.slice(end, end + 2)))
  );
}

/**
 * Where the exact quote is in the text: its old offset when it is still there, otherwise the
 * first place that does not cut a number in half. Undefined when not found.
 */
function findQuote(quote: string, text: string, oldStart: number): { start: number; end: number } | undefined {
  const end = oldStart + quote.length;
  if (text.startsWith(quote, oldStart) && isWhole(text, oldStart, end)) return { start: oldStart, end };
  for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) {
    if (isWhole(text, at, at + quote.length)) return { start: at, end: at + quote.length };
  }
  return undefined;
}

/**
 * `findQuote` for a quote whose text had a space at every tag (`SPACED_EXTRACTOR`): any of its
 * spaces may be missing now, except one between two numbers, which the extractor always keeps.
 * A run of spaces is one optional space: one per space would backtrack exponentially on a hostile quote.
 */
function findSpacedQuote(quote: string, text: string): { start: number; end: number } | undefined {
  const pattern = quote
    .replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")
    .replace(/ +/g, (run, at: number, escaped: string) =>
      /\p{Nd}(?:\\?[.,])?$/u.test(escaped.slice(Math.max(0, at - 4), at)) &&
      /^\p{Nd}/u.test(escaped.slice(at + run.length, at + run.length + 2))
        ? " "
        : " ?"
    );
  for (const match of text.matchAll(new RegExp(pattern, "gu"))) {
    const end = match.index + match[0].length;
    if (isWhole(text, match.index, end)) return { start: match.index, end };
  }
  return undefined;
}

/**
 * Compare a receipt with a page text already read. Pure, no network.
 *
 * The quote is searched as an exact substring of the normalised text, never
 * fuzzily; only the stray spaces of an older extractor may be missing. `verified` needs the same extractor and a receipt `verifyReceipt`
 * accepts. Text too thin to judge (`isExtractionTooThin`) is `cannot_check`,
 * whatever it contains. A quote missing from text that is only part of the page
 * (`truncated`) is `cannot_check`. A longer block or error page is not
 * recognised: a quote missing from it reads as `gone`.
 */
export function recheckAgainstText(receipt: Receipt, source: RecheckSource): RecheckResult {
  const parsed = ReceiptSchema.safeParse(receipt);
  if (!parsed.success) return cannotCheck("malformed", parsed.error.issues[0]?.message);
  const { quote, start, end, extractor } = parsed.data;

  const page = typeof source.text === "string" ? hashed(source.text) : source.text;
  if (isExtractionTooThin(page.text, source.title)) return cannotCheck("blocked_or_thin");

  const sameExtractor = extractor === source.extractor;
  if (sameExtractor && verifyReceipt(parsed.data, page).ok) return { status: "verified", start, end };

  const found =
    findQuote(quote, page.text, start) ??
    (SPACED_EXTRACTOR.test(extractor) ? findSpacedQuote(quote, page.text) : undefined);
  if (found) return { status: "still_stated", ...found };
  if (source.truncated) return cannotCheck("truncated");
  if (sameExtractor) return { status: "gone" };
  return cannotCheck("extractor_changed", `receipt: ${extractor}, page: ${source.extractor}`);
}

/** Read a page for rechecking; a page that cannot be read becomes its `cannot_check` result. */
async function readPage(
  url: string,
  fetchPage: NonNullable<RecheckOptions["fetchPage"]>
): Promise<RecheckSource | RecheckResult> {
  try {
    const page = await fetchPage(url);
    return {
      text: hashed(page.text),
      extractor: page.fetchedWith === "fallback" ? FALLBACK_EXTRACTOR_VERSION : EXTRACTOR_VERSION,
      title: page.title,
      truncated: page.truncated,
    };
  } catch (err: unknown) {
    return cannotCheck("fetch_failed", err instanceof Error ? err.message : String(err));
  }
}

/**
 * Recheck receipts against their live pages. Each distinct URL is read once;
 * results are in input order. A page that cannot be read gives `cannot_check`
 * for its receipts and never throws; malformed receipts are not fetched.
 *
 * The default fetch keeps the first 100,000 characters of a page. A quote not
 * found in them is `cannot_check` (`truncated`); pass a `fetchPage` with a
 * larger `maxChars` to read further.
 */
export async function recheckReceipts(
  receipts: readonly Receipt[],
  options: RecheckOptions = {}
): Promise<RecheckResult[]> {
  const fetchPage = options.fetchPage ?? ((url: string) => fetchPageForUrl(url));
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError(`concurrency must be a positive integer, got ${concurrency}`);
  }

  const urls = [...new Set(receipts.filter((r) => ReceiptSchema.safeParse(r).success).map((r) => r.url))];
  const pages = new Map<string, RecheckSource | RecheckResult>();
  const queue = urls.values();
  const worker = async () => {
    for (const url of queue) pages.set(url, await readPage(url, fetchPage));
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));

  return receipts.map((receipt) => {
    const page = pages.get(receipt?.url);
    if (!page) return cannotCheck("malformed");
    // A malformed receipt can share its URL with a good one, so check it before the page's own failure.
    if ("status" in page) return ReceiptSchema.safeParse(receipt).success ? page : cannotCheck("malformed");
    return recheckAgainstText(receipt, page);
  });
}

/** Recheck one receipt against its live page. See `recheckReceipts`. */
export async function recheckReceipt(receipt: Receipt, options: RecheckOptions = {}): Promise<RecheckResult> {
  const [result] = await recheckReceipts([receipt], options);
  return result as RecheckResult;
}
