// What a checker input says, and the quotes behind it. Shared by the endpoint and the browser-only
// mode. Pure: no network, no DOM.
import {
  isStatedIn,
  type Receipt,
  ReceiptSchema,
  type RecheckReason,
  type RecheckResult,
} from "@atomic-content-protocol/core";

/** Most quotes one check covers. A full ACO (12 facts, a 500-character summary) stays well under it. */
export const MAX_QUOTES = 60;
/** Largest JSON the checker reads, in characters. */
export const MAX_INPUT_CHARS = 256_000;

/** Why an address gave nothing to check. `unreadable`: the page, or the object it links to, could not be read. */
export type NothingToCheck = "no_object" | "not_an_object" | "invalid_object" | "no_quotes" | "unreadable";

/** What the endpoint answers, beside `error`, when an address gave nothing to check. */
export interface Problem {
  reason?: NothingToCheck;
  page?: string;
  /** Where the page's link leads. */
  object?: string;
  /** What makes the object invalid. */
  details?: string[];
  /** How to publish an object. */
  help?: string;
}

/** A problem with what the person gave us. Its message is written for them and is safe to show. */
export class InputError extends Error {
  readonly problem: Problem;
  constructor(message: string, problem: Problem = {}) {
    super(message);
    this.problem = problem;
  }
}

/**
 * One quote to check. `receipt`: the input carries a full receipt (§3.17). `quote`: it carries only
 * the quote and its page, as public Stacklist cards do, so a match can never be `verified`.
 */
export interface QuoteRef {
  basis: "receipt" | "quote";
  quote: string;
  url: string;
  readAt?: string;
  /** What is handed to core's recheck. */
  receipt: Receipt;
}

export interface Claim {
  kind: "fact" | "sentence";
  /** The fact's type, e.g. "price". */
  label?: string;
  text: string;
  quotes: QuoteRef[];
}

export interface CheckInput {
  title?: string;
  sourceUrl?: string;
  claims: Claim[];
  /** Parts of the summary no quote backs. */
  unbacked: string[];
}

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined);
const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRecord) : []);

/** Fields only a full receipt has. With none of them the input gives the quote alone. */
const RECEIPT_ONLY = ["start", "end", "content_hash", "extractor"] as const;
/** Stands in for the extractor a quote-only input does not name. Matches no real one, so never `verified` or `gone`. */
const UNKNOWN_EXTRACTOR = "unknown";

function quoteRef(raw: Rec): QuoteRef {
  const basis = RECEIPT_ONLY.some((key) => raw[key] !== undefined) ? "receipt" : "quote";
  const quote = typeof raw["quote"] === "string" ? raw["quote"] : "";
  const receipt =
    basis === "receipt"
      ? raw
      : {
          quote,
          url: raw["url"],
          start: 0,
          end: quote.length,
          read_at: "1970-01-01T00:00:00Z",
          extractor: UNKNOWN_EXTRACTOR,
          content_hash: `sha256:${"0".repeat(64)}`,
        };
  const readAt = str(raw["read_at"]);
  return {
    basis,
    quote,
    url: typeof raw["url"] === "string" ? raw["url"] : "",
    ...(readAt ? { readAt } : {}),
    receipt: receipt as Receipt, // Core validates it: anything malformed comes back as cannot_check.
  };
}

/** Summary sentences with quotes, and the rest of the summary. An entry no longer in the summary is ignored (§3.17). */
function sentences(aco: Rec): { claims: Claim[]; unbacked: string[] } {
  const summary = str(aco["summary"]);
  if (!summary) return { claims: [], unbacked: [] };
  const claims: Claim[] = [];
  const unbacked: string[] = [];
  let cursor = 0;
  const skipTo = (at: number) => {
    const between = summary.slice(cursor, at).trim();
    if (between) unbacked.push(between);
  };

  const receipts = isRecord(aco["receipts"]) ? list(aco["receipts"]["summary"]) : [];
  const full = receipts.map((e) => ({ text: str(e["text"]), at: e["start"], quotes: list(e["receipts"]) }));
  // Stacklist's public copies name the sentence without its offsets.
  const publicCopy = list(aco["summary_receipts"]).map((e) => ({
    text: str(e["text"]),
    at: undefined,
    quotes: list(e["quotes"]),
  }));
  for (const { text, at, quotes } of full.length > 0 ? full : publicCopy) {
    if (!text || quotes.length === 0) continue;
    const start = typeof at === "number" ? at : summary.indexOf(text, cursor);
    if (start < cursor || !summary.startsWith(text, start)) continue;
    skipTo(start);
    claims.push({ kind: "sentence", text, quotes: quotes.map(quoteRef) });
    cursor = start + text.length;
  }
  skipTo(summary.length);
  return { claims, unbacked };
}

/** Read an ACO as JSON: its frontmatter, `{ frontmatter, body }`, or the JSON copy of a public Stacklist card. */
export function readInput(value: unknown): CheckInput {
  if (!isRecord(value)) throw new InputError("This is not an Atomic Content Object: expected a JSON object.");
  const aco = [value["aco"], value["frontmatter"], value].find(isRecord) as Rec;
  const title = str(value["title"]) ?? str(aco["title"]);
  const sourceUrl = str(value["source_url"]) ?? str(aco["source_url"]);

  const facts = list(aco["facts"]).flatMap((fact): Claim[] => {
    const text = str(fact["value"]);
    const raw = isRecord(fact["receipt"]) ? fact["receipt"] : fact;
    if (!text || typeof raw["quote"] !== "string") return [];
    return [{ kind: "fact", label: str(fact["type"]) ?? "fact", text, quotes: [quoteRef(raw)] }];
  });
  const summary = sentences(aco);
  const claims = [...facts, ...summary.claims];
  if (claims.length === 0) throw new InputError("There are no facts or summary sentences with source quotes here.");
  if (quotesOf(claims).length > MAX_QUOTES) throw new InputError(`Too many quotes: the limit is ${MAX_QUOTES}.`);
  return { ...(title ? { title } : {}), ...(sourceUrl ? { sourceUrl } : {}), claims, unbacked: summary.unbacked };
}

export const quotesOf = (claims: readonly Claim[]): QuoteRef[] => claims.flatMap((claim) => claim.quotes);

/** Parse pasted JSON, with an error a person can act on. */
export function parseJson(text: string): unknown {
  if (text.length > MAX_INPUT_CHARS) throw new InputError("This JSON is too large to check.");
  try {
    return JSON.parse(text);
  } catch {
    throw new InputError("This is not valid JSON.");
  }
}

/** The facts-first reading of an input: facts, then the summary, each with its quotes. Its tokens are counted as is. */
export function factsFirst({ title, sourceUrl, claims, unbacked }: CheckInput): string {
  const line = (claim: Claim) =>
    [
      `- ${claim.label ? `${claim.label}: ` : ""}${claim.text}`,
      ...claim.quotes.map((q) => `  - "${q.quote}"${q.url && q.url !== sourceUrl ? ` (${q.url})` : ""}`),
    ].join("\n");
  const section = (heading: string, lines: string[]) =>
    lines.length > 0 ? `## ${heading}\n\n${lines.join("\n")}` : undefined;
  return [
    title && `# ${title}`,
    sourceUrl && `Source: ${sourceUrl}`,
    section("Facts", claims.filter((c) => c.kind === "fact").map(line)),
    section("Summary", [
      ...claims.filter((c) => c.kind === "sentence").map(line),
      ...unbacked.map((text) => `- ${text}`),
    ]),
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export interface QuoteCheck {
  quote: string;
  url: string;
  read_at?: string;
  basis: QuoteRef["basis"];
  status: RecheckResult["status"];
  reason?: RecheckReason;
  /** What the status means here, in words. */
  message: string;
}

export interface CheckedClaim {
  kind: Claim["kind"];
  label?: string;
  text: string;
  /** Facts only: whether the quote contains every word and number of the value (§3.17). */
  value_in_quote?: boolean;
  checks: QuoteCheck[];
}

export interface TokenView {
  /** The source page as HTML; null when it was not read. */
  html: number | null;
  /** The page's text, as an ACO's Markdown body holds it; null when it was not read. */
  markdown: number | null;
  facts_first: number;
}

export interface CheckResponse {
  title?: string;
  /** The public card that was read, when the input was a card link. */
  card_url?: string;
  /** For an address: the page read, the object it links to, and the host that served that object: whose word it is. */
  page?: string;
  object?: string;
  speaker?: string;
  /** The page the object says it is about. */
  source_url?: string;
  /** For an address: what the publisher should fix. The object is still valid. */
  warnings?: string[];
  claims: CheckedClaim[];
  unbacked: string[];
  pages: { read: number; total: number };
  tokens: TokenView;
  /** The text counted as `facts_first`. */
  facts_first: string;
}

function explain(ref: QuoteRef, result: RecheckResult, why?: string): string {
  if (why) return why;
  switch (result.status) {
    case "verified":
      return "The page text is unchanged and the quote is where the receipt says.";
    case "still_stated":
      return ref.basis === "quote"
        ? "The exact quote is on the page now. This input gives the quote only, so this is a text match, not a full receipt check."
        : "The page text or the way it is read has changed. The exact quote is still there.";
    case "gone":
      return "The exact quote is not in the text we read. The site may have served us a different page.";
    case "cannot_check":
      if (result.reason === "malformed") return "The receipt is incomplete or malformed.";
      if (result.reason === "blocked_or_thin") return "The page gave too little text to judge. It may block readers.";
      if (result.reason === "truncated")
        return "The page is too long to read whole, and the quote is not in the part we read.";
      if (result.reason === "extractor_changed") {
        return ref.basis === "quote"
          ? "The exact quote was not found. This input does not say how the page was read, so we cannot say it is gone."
          : "The exact quote was not found, but the page was read in a different way, so we cannot say it is gone.";
      }
      return "The page could not be read.";
  }
}

/** Put recheck results (in `quotesOf` order) back on their claims. `why` overrides the message. */
export function checkedClaims(
  claims: readonly Claim[],
  results: readonly RecheckResult[],
  why: (ref: QuoteRef, result: RecheckResult) => string | undefined = () => undefined
): CheckedClaim[] {
  let next = 0;
  return claims.map((claim) => ({
    kind: claim.kind,
    ...(claim.label ? { label: claim.label } : {}),
    text: claim.text,
    ...(claim.kind === "fact"
      ? { value_in_quote: claim.quotes.every((ref) => isStatedIn(claim.text, ref.quote)) }
      : {}),
    checks: claim.quotes.map((ref) => {
      const result = results[next++] ?? { status: "cannot_check", reason: "malformed" };
      return {
        quote: ref.quote,
        url: ref.url,
        ...(ref.readAt ? { read_at: ref.readAt } : {}),
        basis: ref.basis,
        status: result.status,
        ...(result.status === "cannot_check" ? { reason: result.reason } : {}),
        message: explain(ref, result, why(ref, result)),
      };
    }),
  }));
}

/** Distinct pages behind a list of quotes, leaving out receipts core will call malformed. */
export const pagesOf = (refs: readonly QuoteRef[]): string[] => [
  ...new Set(refs.filter((ref) => ReceiptSchema.safeParse(ref.receipt).success).map((ref) => ref.receipt.url)),
];
