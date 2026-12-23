import type { Receipt } from "../schema/receipt.schema.js";
import { computeContentHash, normalizeBody } from "./hash.js";
import { EXTRACTOR_VERSION } from "./version.js";

// ---------------------------------------------------------------------------
// Receipts (§3.17): snap a model's quote to the exact source text, and recheck it.
// ---------------------------------------------------------------------------

/** Share of the quote's n-grams that must land on one place in the source. */
export const DEFAULT_SNAP_THRESHOLD = 0.8;
/** Quotes shorter than this, in words, are too weak to locate. */
export const MIN_QUOTE_WORDS = 3;
/** Words a model's copy may drop or add and still snap to one place. */
const MAX_DRIFT_WORDS = 2;

interface Token {
  /** Folded form used for matching (NFKC, lowercase, straight apostrophe). */
  key: string;
  /** Offsets of the word in the normalised source text. */
  start: number;
  end: number;
}

/** A source text prepared for snapping many quotes against it. */
export interface SnapIndex {
  /** The normalised source text that offsets refer to (same normalisation as content_hash). */
  readonly text: string;
  readonly tokens: readonly Token[];
  /** n-gram → word positions, for n = 3 and n = 5. */
  readonly grams: ReadonlyMap<number, ReadonlyMap<string, readonly number[]>>;
}

export interface SnappedQuote {
  /** The exact substring of the normalised source text. */
  quote: string;
  start: number;
  end: number;
  /** Share of the quote's n-grams that matched at this place (1 for an exact match). */
  score: number;
}

export interface SnapOptions {
  /** Default 0.8. */
  threshold?: number;
  /** Default 3. */
  minWords?: number;
  /** The page title: a quote that is only the title is rejected (titles are not body text). */
  title?: string;
}

const WORD = /[\p{L}\p{N}]+(?:['\u2019][\p{L}\p{N}]+)*/gu;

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

const keysOf = (text: string) => tokenize(text).map((t) => t.key);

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
  return { text, tokens, grams };
}

/**
 * Find where a quote sits in the source text and return the source's own text
 * at that place, with its offsets. Returns null when the quote is too short,
 * is only the page title, or does not land on one place with at least
 * `threshold` of its n-grams (5-grams, or 3-grams for quotes under 5 words).
 *
 * The returned quote is always the source's text, never the model's copy, so
 * dropped or joined words, case and curly quotes in the model's copy do not
 * reach the receipt.
 */
export function snapQuote(quote: string, source: string | SnapIndex, options: SnapOptions = {}): SnappedQuote | null {
  const index = typeof source === "string" ? indexSource(source) : source;
  const threshold = options.threshold ?? DEFAULT_SNAP_THRESHOLD;
  const minWords = options.minWords ?? MIN_QUOTE_WORDS;

  const q = keysOf(normalizeBody(quote));
  if (q.length < minWords) return null;
  if (typeof options.title === "string") {
    const title = keysOf(normalizeBody(options.title));
    if (title.length > 0 && title.join(" ") === q.join(" ")) return null;
  }

  const n = q.length >= 5 ? 5 : 3;
  const qGrams = gramsOf(q, n);
  if (qGrams.length === 0) return null;
  const positions = index.grams.get(n);
  if (!positions) return null;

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
  const matchedGrams = new Set(near.map((m) => m.i)).size;
  const score = matchedGrams / qGrams.length;
  if (score < threshold) return null;

  let first = Math.min(...near.map((m) => m.pos));
  let last = Math.max(...near.map((m) => m.pos)) + n - 1;

  // The matched n-grams can stop short of the quote's edges when the drift is
  // in the first or last few words. Extend each edge to where the quote's own
  // first or last word sits, looking no further than the unmatched words plus drift.
  const headWords = Math.min(...near.map((m) => m.i));
  const tailWords = q.length - (Math.max(...near.map((m) => m.i)) + n);
  const firstKey = q[0];
  const lastKey = q[q.length - 1];
  for (let k = first - 1; headWords > 0 && k >= Math.max(0, first - headWords - MAX_DRIFT_WORDS); k--) {
    if (index.tokens[k]?.key === firstKey) {
      first = k;
      break;
    }
  }
  const tailLimit = Math.min(index.tokens.length - 1, last + tailWords + MAX_DRIFT_WORDS);
  for (let k = last + 1; tailWords > 0 && k <= tailLimit; k++) {
    if (index.tokens[k]?.key === lastKey) {
      last = k;
      break;
    }
  }

  const firstToken = index.tokens[first];
  const lastToken = index.tokens[last];
  if (!firstToken || !lastToken) return null;
  const start = firstToken.start;
  const end = lastToken.end;
  return { quote: index.text.slice(start, end), start, end, score };
}

export interface ReceiptSource {
  /** The extracted text the ACO was built from (decoded once, as fetch returns it). */
  text: string;
  /** The page the text was read from. */
  url: string;
  /** When the text was read, ISO 8601. */
  readAt: string;
}

/**
 * Snap a quote and build the receipt for it, or return null when it does not snap.
 * Pass a prepared `SnapIndex` as `index` when making many receipts from one source.
 */
export function receiptFor(
  quote: string,
  source: ReceiptSource,
  options: SnapOptions & { index?: SnapIndex } = {}
): Receipt | null {
  const index = options.index ?? indexSource(source.text);
  const snapped = snapQuote(quote, index, options);
  if (!snapped) return null;
  return {
    quote: snapped.quote,
    start: snapped.start,
    end: snapped.end,
    url: source.url,
    read_at: source.readAt,
    extractor: EXTRACTOR_VERSION,
    content_hash: computeContentHash(source.text),
  };
}

export type ReceiptCheck = { ok: true } | { ok: false; reason: "hash_mismatch" | "quote_mismatch" };

/**
 * Recheck a receipt against a source text with no model call: the source must
 * hash to the receipt's `content_hash`, and the text at the receipt's offsets
 * must equal its quote.
 */
export function verifyReceipt(
  receipt: Pick<Receipt, "quote" | "start" | "end" | "content_hash">,
  sourceText: string
): ReceiptCheck {
  if (computeContentHash(sourceText) !== receipt.content_hash.toLowerCase()) {
    return { ok: false, reason: "hash_mismatch" };
  }
  if (normalizeBody(sourceText).slice(receipt.start, receipt.end) !== receipt.quote) {
    return { ok: false, reason: "quote_mismatch" };
  }
  return { ok: true };
}
