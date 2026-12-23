import {
  type Fact,
  indexSource,
  isStatedIn,
  MAX_FACTS,
  receiptFor,
  type SnapIndex,
} from "@atomic-content-protocol/core";
import { z } from "zod";
import type { IEnrichmentProvider, StructuredSchema } from "../providers/provider.interface.js";
import { structuredCompleteWithModel } from "./provider-meta.js";
import type { ReceiptOrigin } from "./receipt-source.js";

/** Fact types the extractor asks for. `type` is an open set (§3.17); anything else is stored as "other". */
export const FACT_TYPES = [
  "name",
  "what_it_is",
  "location",
  "hours",
  "price",
  "contact",
  "offering",
  "person",
  "date",
  "number",
  "other",
] as const;

/**
 * How much of the source text the model reads, in characters. Passages are
 * snapped against the whole text, so a passage the model copied from the
 * window still gets the right offsets. 12,000 is what LAB-1848 round 4 used.
 */
const FACTS_WINDOW = 12_000;
/** Longest stored fact value, in characters. Values are meant to be short. */
const MAX_FACT_VALUE_CHARS = 200;

/**
 * Structured-output schema for fact extraction. `maxItems` is advisory: the
 * Anthropic provider strips it (its decoder rejects it), so the cap is enforced
 * by `FactsOutputSchema`.
 */
export const FACTS_SCHEMA: StructuredSchema = {
  name: "extract_facts",
  description: "Facts stated in the content, each with the passage that states it",
  parameters: {
    type: "object",
    properties: {
      facts: {
        type: "array",
        maxItems: MAX_FACTS,
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: [...FACT_TYPES] },
            value: {
              type: "string",
              description: "The fact, short, using only words and numbers that appear in its passage",
            },
            passage: { type: "string", description: "Verbatim passage from the Content that states the fact" },
          },
          required: ["type", "value", "passage"],
        },
      },
    },
    required: ["facts"],
  },
};

const RawFact = z.object({ type: z.string(), value: z.string(), passage: z.string() });

/** A fact the model proposed, before its passage is located in the source text. */
export interface ProposedFact {
  type: string;
  value: string;
  passage: string;
}

/**
 * Proposals read from one answer, at most. The 12-fact cap applies to the facts
 * kept (after snapping and dedup), so proposals that fail do not use it up; this
 * only bounds the work when a provider ignores `maxItems` (Anthropic strips it).
 */
const MAX_PROPOSED = MAX_FACTS * 3;

/**
 * Validates and normalises the model's output. Malformed items are skipped; an
 * unknown `type` becomes "other"; at most `MAX_PROPOSED` are read, in the model's
 * order. Fails only when the payload is not shaped like the schema.
 */
export const FactsOutputSchema = z.object({ facts: z.array(z.unknown()) }).transform(({ facts }): ProposedFact[] => {
  const out: ProposedFact[] = [];
  for (const item of facts) {
    if (out.length >= MAX_PROPOSED) break;
    const parsed = RawFact.safeParse(item);
    if (!parsed.success) continue;
    const value = parsed.data.value.trim().replace(/\s+/g, " ");
    const passage = parsed.data.passage.trim();
    if (!value || value.length > MAX_FACT_VALUE_CHARS || !passage) continue;
    const type = parsed.data.type.trim().toLowerCase();
    out.push({ type: (FACT_TYPES as readonly string[]).includes(type) ? type : "other", value, passage });
  }
  return out;
});

export function buildFactsPrompt(title: string, text: string): string {
  return `Title: ${title.slice(0, 200)}
Content:
${text.slice(0, FACTS_WINDOW)}

Extract up to ${MAX_FACTS} facts about this content's business or subject that a customer, or an AI assistant answering questions about it, would need to get right: what it is, location or address, opening hours, prices, contact details, main offerings, key people, dates (founded, opening, events) and key numbers.
For each fact give its type, the value, and a passage copied VERBATIM from the Content (no edits, no joining of separate passages, at least 3 words) that states it.
Write each value using only words and numbers that appear in its passage: "after 4:00 pm", not "4pm"; "Monday to Friday", not "Mon-Fri".
Only facts the Content states. Do not infer a city, state, date or number the Content does not say. Skip navigation, cookie and legal text. If the Content states fewer facts, return fewer.`;
}

export interface ExtractedFacts {
  /** Facts whose passage was found in the source text and states the value, at most `MAX_FACTS`. */
  facts: Fact[];
  /** How many facts the model proposed (after malformed items were skipped; 0 when the output was malformed). */
  proposed: number;
  /** Model that answered (after any router fallback). */
  model: string;
}

/**
 * Extract facts from a source text, each with a receipt (§3.17).
 *
 * The model proposes facts with a passage it copied. Each passage is snapped
 * against the whole source text (`receiptFor`), so the receipt quotes the source's
 * own words at their offsets. A fact is dropped when its passage does not snap, is
 * only the title, or does not state the value (`isStatedIn` on the snapped span:
 * snapping tolerates a wrong word, so "72 guest rooms" can snap to "27 guest rooms").
 * Repeats of the same type and value are dropped, and at most `MAX_FACTS` are kept.
 * Output not shaped like the schema yields no facts rather than an error, so a
 * pipeline after this one still runs; provider errors still throw.
 *
 * `origin` is where and when the text was read (an absolute http(s) URL and an
 * ISO 8601 date-time; see `ReceiptSchema`). `text` must already be decoded (fetch output is); pass the `indexSource` result
 * when the same text is also used for other receipts.
 */
export async function extractFacts(
  text: string | SnapIndex,
  title: string,
  provider: IEnrichmentProvider,
  origin: ReceiptOrigin
): Promise<ExtractedFacts> {
  const index = typeof text === "string" ? indexSource(text) : text;
  const { result, model } = await structuredCompleteWithModel<unknown>(
    provider,
    buildFactsPrompt(title, index.text),
    FACTS_SCHEMA,
    { maxTokens: 2_048, temperature: 0 }
  );

  const parsed = FactsOutputSchema.safeParse(result);
  if (!parsed.success) return { facts: [], proposed: 0, model };

  const facts: Fact[] = [];
  const seen = new Set<string>();
  for (const proposed of parsed.data) {
    if (facts.length >= MAX_FACTS) break;
    const receipt = receiptFor(
      proposed.passage,
      {
        text: index,
        url: origin.url,
        readAt: origin.readAt,
        ...(origin.extractor ? { extractor: origin.extractor } : {}),
      },
      { title }
    );
    if (!receipt || !isStatedIn(proposed.value, receipt.quote)) continue;
    const key = `${proposed.type}\u0000${proposed.value.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    facts.push({ type: proposed.type, value: proposed.value, receipt });
  }

  return { facts, proposed: parsed.data.length, model };
}
