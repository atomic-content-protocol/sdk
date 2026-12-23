import {
  indexSource,
  MAX_RECEIPTS_PER_SENTENCE,
  type Receipt,
  receiptFor,
  type SnapIndex,
  type SummarySentenceReceipts,
  SummarySentenceReceiptsSchema,
} from "@atomic-content-protocol/core";
import { z } from "zod";
import type { IEnrichmentProvider, StructuredSchema } from "../providers/provider.interface.js";
import type { FactSource } from "./facts.js";
import { structuredCompleteWithModel } from "./provider-meta.js";

/** Spec limit for `summary` (ACP §3). Whole sentences are dropped to fit; none is cut. */
const MAX_SUMMARY_CHARS = 500;
/** Passages the model is asked to pick. */
const MIN_PASSAGES = 4;
const MAX_PASSAGES = 8;
/** Sentences kept from the writer, at most. The prompt asks for 2. */
const MAX_SENTENCES = 4;
/**
 * How much of the source text the passage picker reads, in characters: what
 * LAB-1848 round 3 measured (20 of 20 sentences backed). Passages are snapped
 * against the whole text, so offsets are right wherever the passage sits.
 */
const PICK_WINDOW = 4_000;

/** First call: the passages a summary should be written from. `minItems`/`maxItems` are advisory (Anthropic strips them). */
export const PICK_PASSAGES_SCHEMA: StructuredSchema = {
  name: "pick_passages",
  description: "Pick the passages a summary of this content should be written from",
  parameters: {
    type: "object",
    properties: {
      passages: { type: "array", items: { type: "string" }, minItems: MIN_PASSAGES, maxItems: MAX_PASSAGES },
    },
    required: ["passages"],
  },
};

/** Second call: the summary, each sentence naming the passages it uses. */
export const WRITE_SUMMARY_SCHEMA: StructuredSchema = {
  name: "write_summary",
  description: "Write a summary from the numbered passages only",
  parameters: {
    type: "object",
    properties: {
      sentences: {
        type: "array",
        minItems: 2,
        maxItems: 2,
        items: {
          type: "object",
          properties: {
            sentence: { type: "string" },
            passages: {
              type: "array",
              items: { type: "integer" },
              minItems: 1,
              description: "Numbers of the passages this sentence uses",
            },
          },
          required: ["sentence", "passages"],
        },
      },
    },
    required: ["sentences"],
  },
};

const PickOutputSchema = z.object({ passages: z.array(z.unknown()) }).transform(({ passages }) =>
  passages
    .filter((p): p is string => typeof p === "string")
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, MAX_PASSAGES)
);

const RawSentence = z.object({ sentence: z.string(), passages: z.array(z.unknown()) });
const WriteOutputSchema = z.object({ sentences: z.array(z.unknown()) }).transform(({ sentences }) =>
  sentences
    .flatMap((item) => {
      const parsed = RawSentence.safeParse(item);
      if (!parsed.success) return [];
      const text = parsed.data.sentence.trim().replace(/\s+/g, " ");
      const cited = parsed.data.passages.filter((n): n is number => Number.isInteger(n));
      return text ? [{ text, cited }] : [];
    })
    .slice(0, MAX_SENTENCES)
);

export function buildPickPassagesPrompt(title: string, text: string): string {
  return `Title: ${title.slice(0, 200)}
Content:
${text.slice(0, PICK_WINDOW)}

Pick ${MIN_PASSAGES} to ${MAX_PASSAGES} passages from the Content that together say what this content is and what it offers: who or what it is, where, the main offerings, and any key facts (numbers, dates, names).
Copy each passage VERBATIM from the Content: no edits, no joining of separate passages. A passage may be a whole sentence or a short phrase such as a list item, but at least 3 words.`;
}

export function buildWriteSummaryPrompt(title: string, passages: readonly string[]): string {
  return `Write a summary in exactly 2 sentences, max ${MAX_SUMMARY_CHARS} characters in total, starting with the subject.
You may use ONLY the facts in the numbered passages below. Do not add anything they do not say: no locations, dates, numbers, names, products or qualities that are not in a passage, and no inference from general knowledge. Paraphrasing is fine. For each sentence, list the numbers of the passages it uses.

0. (title) ${title.slice(0, 200)}
${passages.map((p, i) => `${i + 1}. ${p}`).join("\n")}`;
}

export interface GroundedSummary {
  /** The summary: whole sentences only, at most 500 characters. */
  summary: string;
  /** One entry per sentence, in order, with offsets into `summary` (§3.17 `receipts.summary`). */
  sentences: SummarySentenceReceipts[];
  /** Passages the picker proposed, and how many of them were found in the source text. */
  passages: { proposed: number; located: number };
  /** Model that wrote the summary (after any router fallback). */
  model: string;
}

/**
 * Write a summary in which every sentence carries receipts (§3.17): pick
 * passages first, locate them in the source text, then write only from them.
 *
 * 1. The model picks 4 to 8 passages from the start of the source text. Each
 *    is snapped against the whole text (`receiptFor`); one that does not snap,
 *    or is only the title, is dropped. With none left, no summary is written.
 * 2. A second call writes the summary from those passages, now in the source's
 *    own words, and names the passages each sentence uses. The title is shown
 *    as passage 0 so the summary can name its subject, but it never becomes a
 *    receipt.
 * 3. A sentence that names no located passage is dropped. Sentences that would
 *    take the summary past 500 characters are dropped whole.
 *
 * Returns null when no sentence is left. Two model calls, or one when no
 * passage is found.
 */
export async function groundedSummary(
  text: string | SnapIndex,
  title: string,
  provider: IEnrichmentProvider,
  source: FactSource
): Promise<GroundedSummary | null> {
  const index = typeof text === "string" ? indexSource(text) : text;
  const receiptSource = {
    text: index,
    url: source.url,
    readAt: source.readAt,
    ...(source.extractor ? { extractor: source.extractor } : {}),
  };

  const pick = await structuredCompleteWithModel<unknown>(
    provider,
    buildPickPassagesPrompt(title, index.text),
    PICK_PASSAGES_SCHEMA,
    { maxTokens: 1_536, temperature: 0 }
  );
  const proposed = parseOrThrow(PickOutputSchema, pick.result, "Passage picking");

  const located: Receipt[] = [];
  for (const passage of proposed) {
    const receipt = receiptFor(passage, receiptSource, { title });
    if (receipt && !located.some((r) => r.start === receipt.start && r.end === receipt.end)) located.push(receipt);
  }
  if (located.length === 0) return null;

  const write = await structuredCompleteWithModel<unknown>(
    provider,
    buildWriteSummaryPrompt(
      title,
      located.map((r) => r.quote)
    ),
    WRITE_SUMMARY_SCHEMA,
    { maxTokens: 1_024, temperature: 0.3 }
  );
  const written = parseOrThrow(WriteOutputSchema, write.result, "Summary writing");

  let summary = "";
  const sentences: SummarySentenceReceipts[] = [];
  for (const { text: sentence, cited } of written) {
    // Passage 0 is the title, never a receipt; numbers outside 1..n name nothing.
    const receipts = [...new Set(cited)]
      .filter((n) => n >= 1 && n <= located.length)
      .map((n) => located[n - 1] as Receipt)
      .slice(0, MAX_RECEIPTS_PER_SENTENCE);
    if (receipts.length === 0) continue;

    const start = summary ? summary.length + 1 : 0;
    if (start + sentence.length > MAX_SUMMARY_CHARS) continue;
    const entry = { start, end: start + sentence.length, text: sentence, receipts };
    // Built to the schema; checked so a bug here never stores a malformed entry.
    if (!SummarySentenceReceiptsSchema.safeParse(entry).success) continue;
    summary = summary ? `${summary} ${sentence}` : sentence;
    sentences.push(entry);
  }
  if (sentences.length === 0) return null;

  return { summary, sentences, passages: { proposed: proposed.length, located: located.length }, model: write.model };
}

function parseOrThrow<T>(schema: z.ZodType<T>, raw: unknown, step: string): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`);
    throw new Error(`${step} output failed validation: ${issues.join("; ")}`);
  }
  return parsed.data;
}
