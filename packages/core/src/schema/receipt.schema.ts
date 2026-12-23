import { z } from "zod";

// ---------------------------------------------------------------------------
// Receipts (§3.17)
// ---------------------------------------------------------------------------

/** Longest quote a receipt may carry, in characters. */
export const MAX_RECEIPT_QUOTE_CHARS = 600;
/** Most receipts one summary sentence may carry. */
export const MAX_RECEIPTS_PER_SENTENCE = 8;
/** Most facts one ACO may carry. */
export const MAX_FACTS = 12;

/**
 * ReceiptSchema — the exact passage a machine-written statement came from (§3.17).
 *
 * `quote` is a verbatim substring of the source text (the extracted page text the
 * ACO was built from), never model output. `start` and `end` locate it in that text,
 * and `content_hash` names that text, so code can recheck the receipt without a model.
 * Offsets are UTF-16 code units in the normalised source text (§3.17).
 *
 * The schema carries a `.refine` (offsets must span the quote), so in Zod 4 add
 * fields with `.safeExtend()` rather than `.extend()`.
 */
export const ReceiptSchema = z
  .object({
    /** The exact substring of the source text. */
    quote: z.string().min(1).max(MAX_RECEIPT_QUOTE_CHARS),
    /** Character offset of `quote` in the source text. */
    start: z.number().int().min(0),
    /** Exclusive end offset: `sourceText.slice(start, end) === quote`. */
    end: z.number().int().min(1),
    /**
     * The page the source text was read from: an absolute http(s) URL with no
     * surrounding whitespace, since readers turn it into a link (§3.17).
     */
    // The regex runs first: z.url() trims its input, so a padded URL would pass it.
    url: z
      .string()
      .regex(/^https?:\/\/\S+$/i, "must be an absolute http(s) URL with no surrounding whitespace")
      .pipe(z.url({ protocol: /^https?$/ })),
    /** When the source text was read: an ISO 8601 date and time, with `Z` or a `±hh:mm` offset. */
    read_at: z.iso.datetime({ offset: true }),
    /** Extractor that produced the source text, e.g. "acp-core-extract/1" (`EXTRACTOR_VERSION`). */
    extractor: z.string().min(1),
    /** "sha256:<hex>" of the normalised source text the offsets refer to. */
    content_hash: z.string().regex(/^sha256:[0-9a-f]{64}$/, "must be sha256: followed by 64 lowercase hex digits"),
  })
  .passthrough()
  .refine((r) => r.end - r.start === r.quote.length, {
    message: "end - start must equal the quote length",
    path: ["end"],
  });

export type Receipt = z.infer<typeof ReceiptSchema>;

/**
 * SummarySentenceReceiptsSchema — one sentence of the summary and the receipts that back it.
 * `start`/`end` are offsets in the `summary` string; `text` is that sentence, so an edit
 * to the summary is detectable (`acoWarnings`).
 */
export const SummarySentenceReceiptsSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    text: z.string().min(1),
    receipts: z.array(ReceiptSchema).min(1).max(MAX_RECEIPTS_PER_SENTENCE),
  })
  .passthrough()
  .refine((s) => s.end - s.start === s.text.length, {
    message: "end - start must equal the sentence length",
    path: ["end"],
  });

export type SummarySentenceReceipts = z.infer<typeof SummarySentenceReceiptsSchema>;

/**
 * ReceiptsSchema — the top-level `receipts` object, keyed by the field the receipts back.
 * Only `summary` is defined in this version; other keys are kept (forward compatibility).
 */
export const ReceiptsSchema = z
  .object({
    summary: z.array(SummarySentenceReceiptsSchema).optional(),
  })
  .passthrough();

export type Receipts = z.infer<typeof ReceiptsSchema>;

/** FactSchema — one fact stated by the source, with the passage that states it. */
export const FactSchema = z
  .object({
    /** What the fact is about, e.g. "price", "address", "capacity". Open set. */
    type: z.string().min(1),
    /** The value as stated, e.g. "27 guest rooms". */
    value: z.string().min(1),
    receipt: ReceiptSchema,
  })
  .passthrough();

export type Fact = z.infer<typeof FactSchema>;
