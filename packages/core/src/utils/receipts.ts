import { MAX_RECEIPT_QUOTE_CHARS, type Receipt, ReceiptSchema } from "../schema/receipt.schema.js";
import { computeContentHash, normalizeBody } from "./hash.js";
import { EXTRACTOR_VERSION } from "./version.js";

// ---------------------------------------------------------------------------
// Receipts (§3.17): snap a model's quote to the exact source text, and recheck it.
// ---------------------------------------------------------------------------

/** Share of the quote's n-grams that must land on one place in the source. */
export const DEFAULT_SNAP_THRESHOLD = 0.8;
/** Quotes shorter than this, in words, are too weak to locate. Also the floor for `minWords`. */
export const MIN_QUOTE_WORDS = 3;
/** Words a model's copy may drop or add and still snap to one place. */
const MAX_DRIFT_WORDS = 2;

interface Token {
  /** Folded form used for matching (NFKC, lowercase, straight apostrophe). */
  key: string;
  /** Offsets of the word in the normalised source text (UTF-16 code units). */
  start: number;
  end: number;
}

interface IndexData {
  tokens: Token[];
  /** n-gram → word positions, for n = 3 and n = 5. */
  grams: Map<number, Map<string, number[]>>;
}

/**
 * A source text prepared for snapping many quotes against it. Opaque apart from
 * the normalised text the offsets refer to and its content hash.
 */
export interface SnapIndex {
  /** The normalised source text (same normalisation as `content_hash`). */
  readonly text: string;
  /** `computeContentHash` of the source text, computed once. */
  readonly contentHash: string;
}

/** Internals stay out of the public type, so they can change without breaking callers. */
const INDEX_DATA = new WeakMap<SnapIndex, IndexData>();

export interface SnappedQuote {
  /** The exact substring of the normalised source text. */
  quote: string;
  start: number;
  end: number;
  /** Share of the quote's n-grams that matched at this place (1 for an exact match). */
  score: number;
}

export interface SnapOptions {
  /** Share of n-grams that must land on one place, in (0, 1]. Default 0.8. */
  threshold?: number;
  /** Fewest words a quote may have; values below 3 are raised to 3. Default 3. */
  minWords?: number;
  /** The page title: a quote that is, or snaps to, only the title is rejected (titles are not body text). */
  title?: string;
}

/**
 * A word: letters, numbers and combining marks, with inner apostrophes. Scripts
 * written without spaces (Chinese, Japanese, Thai) come out as one long "word"
 * per run, so quotes in them do not snap; see §3.17.
 */
const WORD = /[\p{L}\p{N}\p{M}]+(?:['\u2019][\p{L}\p{N}\p{M}]+)*/gu;

const fold = (word: string) =>
  word
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\u2019/g, "'");

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const m of text.matchAll(WORD)) {
    tokens.push({ key: fold(m[0]), start: m.index, end: m.index + m[0].length });
  }
  return tokens;
}

/** The folded words of a text, as snapping compares them. Internal to core. */
export const keysOf = (text: string) => tokenize(text).map((t) => t.key);

function gramsOf(keys: readonly string[], n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i + n <= keys.length; i++) out.push(keys.slice(i, i + n).join(" "));
  return out;
}

/**
 * Prepare a source text for snapping. The text is normalised exactly as
 * `computeContentHash` does, so receipt offsets and `content_hash` agree.
 * The text must already be decoded (fetch output is); it is not decoded again.
 */
export function indexSource(sourceText: string): SnapIndex {
  const text = normalizeBody(sourceText);
  const tokens = tokenize(text);
  const keys = tokens.map((t) => t.key);
  const grams = new Map<number, Map<string, number[]>>();
  for (const n of [3, 5]) {
    const byGram = new Map<string, number[]>();
    gramsOf(keys, n).forEach((g, i) => {
      const positions = byGram.get(g);
      if (positions) positions.push(i);
      else byGram.set(g, [i]);
    });
    grams.set(n, byGram);
  }
  const index: SnapIndex = Object.freeze({ text, contentHash: computeContentHash(text) });
  INDEX_DATA.set(index, { tokens, grams });
  return index;
}

/** The internals of an index made by `indexSource`; any other object is indexed from its text. */
function dataOf(source: string | SnapIndex): { index: SnapIndex; data: IndexData } {
  const index = typeof source === "string" ? indexSource(source) : source;
  const data = INDEX_DATA.get(index);
  if (data) return { index, data };
  const rebuilt = indexSource(index.text);
  return { index: rebuilt, data: INDEX_DATA.get(rebuilt) as IndexData };
}

/**
 * Find where a quote sits in the source text and return the source's own text
 * at that place, with its offsets. Returns null when the quote is too short,
 * is (or snaps to) only the page title, or does not land on one place with at
 * least `threshold` of its n-grams (5-grams, or 3-grams for quotes under 5 words).
 *
 * The returned quote is always the source's text, never the model's copy, so
 * dropped or joined words, case and curly quotes in the model's copy do not
 * reach the receipt. Snapping tolerates a wrong word inside a long quote; check
 * values separately (`isStatedIn`).
 */
export function snapQuote(quote: string, source: string | SnapIndex, options: SnapOptions = {}): SnappedQuote | null {
  const threshold = options.threshold ?? DEFAULT_SNAP_THRESHOLD;
  if (!(threshold > 0 && threshold <= 1)) throw new RangeError(`threshold must be in (0, 1], got ${threshold}`);
  const minWords = Math.max(MIN_QUOTE_WORDS, options.minWords ?? MIN_QUOTE_WORDS);
  const { index, data } = dataOf(source);

  const q = keysOf(normalizeBody(quote));
  if (q.length < minWords) return null;
  const titleKeys = typeof options.title === "string" ? keysOf(normalizeBody(options.title)).join(" ") : "";
  if (titleKeys !== "" && titleKeys === q.join(" ")) return null;

  const n = q.length >= 5 ? 5 : 3;
  const qGrams = gramsOf(q, n);
  const positions = data.grams.get(n);
  if (qGrams.length === 0 || !positions) return null;

  // Each matching n-gram votes for the word offset where the quote would start.
  const matches: { i: number; pos: number }[] = [];
  const votes = new Map<number, number>();
  qGrams.forEach((g, i) => {
    for (const pos of positions.get(g) ?? []) {
      matches.push({ i, pos });
      votes.set(pos - i, (votes.get(pos - i) ?? 0) + 1);
    }
  });
  let best: { offset: number; votes: number } | null = null;
  for (const [offset, v] of votes) {
    if (!best || v > best.votes || (v === best.votes && offset < best.offset)) best = { offset, votes: v };
  }
  if (!best) return null;
  const bestOffset = best.offset;

  // A word the model dropped or added shifts the later n-grams by one or two
  // positions, so count every match within that drift of the winning offset,
  // and take the span those matches actually cover in the source.
  const near = matches.filter((m) => Math.abs(m.pos - m.i - bestOffset) <= MAX_DRIFT_WORDS);
  const score = new Set(near.map((m) => m.i)).size / qGrams.length;
  if (score < threshold) return null;

  let first = Math.min(...near.map((m) => m.pos));
  let last = Math.max(...near.map((m) => m.pos)) + n - 1;

  // The matched n-grams can stop short of the quote's edges when the drift is
  // in the first or last few words. Extend each edge to where the quote's own
  // first or last word sits, looking no further than the unmatched words plus drift.
  const headWords = Math.min(...near.map((m) => m.i));
  const tailWords = q.length - (Math.max(...near.map((m) => m.i)) + n);
  for (let k = first - 1; headWords > 0 && k >= Math.max(0, first - headWords - MAX_DRIFT_WORDS); k--) {
    if (data.tokens[k]?.key === q[0]) {
      first = k;
      break;
    }
  }
  const tailLimit = Math.min(data.tokens.length - 1, last + tailWords + MAX_DRIFT_WORDS);
  for (let k = last + 1; tailWords > 0 && k <= tailLimit; k++) {
    if (data.tokens[k]?.key === q[q.length - 1]) {
      last = k;
      break;
    }
  }

  const firstToken = data.tokens[first];
  const lastToken = data.tokens[last];
  if (!firstToken || !lastToken) return null;
  const snapped = index.text.slice(firstToken.start, lastToken.end);
  // A quote with a word or two more than the title can still snap onto the title alone.
  if (titleKeys !== "" && keysOf(snapped).join(" ") === titleKeys) return null;
  return { quote: snapped, start: firstToken.start, end: lastToken.end, score };
}

/**
 * True when every word and number of `value` appears in `quote` (folded the same
 * way as snapping). Use it before trusting a fact: snapping tolerates a wrong
 * token inside a long quote, so "72 guest rooms" can snap to "27 guest rooms".
 */
export function isStatedIn(value: string, quote: string): boolean {
  const words = keysOf(normalizeBody(value));
  if (words.length === 0) return false;
  const inQuote = new Set(keysOf(normalizeBody(quote)));
  return words.every((w) => inQuote.has(w));
}

export interface ReceiptSource {
  /**
   * The extracted text the ACO was built from (decoded once, as fetch returns
   * it), or an index made from it with `indexSource` when making many receipts.
   */
  text: string | SnapIndex;
  /** The page the text was read from: an absolute http(s) URL, or `receiptFor` returns null. */
  url: string;
  /** When the text was read: ISO 8601 date and time with `Z` or `±hh:mm` (`Date#toISOString()`), or `receiptFor` returns null. */
  readAt: string;
  /**
   * How the text was extracted. Default `EXTRACTOR_VERSION`; pass
   * `FALLBACK_EXTRACTOR_VERSION` for text a fetch fallback (a real browser) produced.
   */
  extractor?: string;
}

/**
 * Snap a quote and build its receipt. Returns null when the quote does not snap,
 * when the snapped passage is longer than a receipt may be (600 characters), or
 * when the result would not pass `ReceiptSchema` (for example an empty `url`).
 */
export function receiptFor(quote: string, source: ReceiptSource, options: SnapOptions = {}): Receipt | null {
  const { index } = dataOf(source.text);
  const snapped = snapQuote(quote, index, options);
  if (!snapped || snapped.quote.length > MAX_RECEIPT_QUOTE_CHARS) return null;
  const receipt = {
    quote: snapped.quote,
    start: snapped.start,
    end: snapped.end,
    url: source.url,
    read_at: source.readAt,
    extractor: source.extractor ?? EXTRACTOR_VERSION,
    content_hash: index.contentHash,
  };
  return ReceiptSchema.safeParse(receipt).success ? receipt : null;
}

export type ReceiptCheck = { ok: true } | { ok: false; reason: "malformed" | "hash_mismatch" | "quote_mismatch" };

/**
 * Recheck a receipt against a source text with no model call. It must be
 * well-formed (non-empty quote, integer offsets with 0 <= start < end <= text
 * length, `end - start` equal to the quote length), the source must hash to its
 * `content_hash`, and the text at its offsets must equal its quote. Use it on
 * every receipt you did not make yourself.
 */
export function verifyReceipt(
  receipt: Pick<Receipt, "quote" | "start" | "end" | "content_hash">,
  source: string | SnapIndex
): ReceiptCheck {
  const text = typeof source === "string" ? normalizeBody(source) : source.text;
  const { quote, start, end, content_hash } = receipt;
  const wellFormed =
    typeof quote === "string" &&
    quote.length > 0 &&
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    start < end &&
    end <= text.length &&
    end - start === quote.length &&
    typeof content_hash === "string";
  if (!wellFormed) return { ok: false, reason: "malformed" };
  const hash = typeof source === "string" ? computeContentHash(source) : source.contentHash;
  if (hash !== content_hash) return { ok: false, reason: "hash_mismatch" };
  if (text.slice(start, end) !== quote) return { ok: false, reason: "quote_mismatch" };
  return { ok: true };
}
