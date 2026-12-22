// LAB-1848, step 2 (needs ANTHROPIC_API_KEY): for every card in sample.json,
//  A. generate a fresh summary with the production prompt + a quote per sentence;
//  B. ask for a supporting quote for each sentence of the card's existing public summary.
// Then check every quote mechanically against the page text. Writes results.json,
// report.md and spotcheck.md next to this file. Never prints the key.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SDK = fileURLToPath(new URL("../../packages", import.meta.url)); // this repo's built packages (npx turbo build)
const { ProviderRouter, UNIFIED_SCHEMA, buildUnifiedPrompt } = await import(`${SDK}/enrichment/dist/index.js`);

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Run with: node --env-file=<path to a .env that has it> run.mjs");
  process.exit(1);
}

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "out"); // outputs, git-ignored
const sample = JSON.parse(await readFile(path.join(HERE, "sample.json"), "utf8"));
const router = ProviderRouter.fromConfig({ quality: "fast", anthropic: { apiKey: process.env.ANTHROPIC_API_KEY } });

const MIN_QUOTE_WORDS = 5;
const PROMPT_WINDOW = 4_000; // what buildUnifiedPrompt sends of the body
const SEARCH_WINDOW = 20_000; // what B lets the model search for a quote

// ---- mechanical check -------------------------------------------------------
const norm = (s) =>
  ` ${(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()} `;
const words = (s) => norm(s).trim().split(" ").filter(Boolean).length;

function check(quote, pageText) {
  if (!quote || typeof quote !== "string") return { grounded: false, reason: "no quote" };
  if (words(quote) < MIN_QUOTE_WORDS) return { grounded: false, reason: "quote under 5 words" };
  const q = norm(quote);
  if (!norm(pageText).includes(q)) return { grounded: false, reason: "quote not on page" };
  return { grounded: true, in_prompt_window: norm(pageText.slice(0, PROMPT_WINDOW)).includes(q) };
}

const splitSentences = (s) =>
  s.trim().split(/(?<=[.!?])\s+(?=["'\u201c(]?[A-Z0-9])/).map((x) => x.trim()).filter(Boolean);

// ---- A: production prompt + one instruction ----------------------------------
const EVIDENCE_RULE = `
6. Evidence: for EACH sentence of the summary, copy one passage of at least ${MIN_QUOTE_WORDS} consecutive words, VERBATIM from the Content above, that supports it. Do not paraphrase, shorten or fix the passage. Put it in summary_evidence, in summary order.`;

const SCHEMA_A = structuredClone(UNIFIED_SCHEMA);
SCHEMA_A.parameters.properties.summary_evidence = {
  type: "array",
  description: "One entry per summary sentence, in order",
  items: {
    type: "object",
    properties: {
      sentence: { type: "string", description: "The summary sentence, exactly as written in summary" },
      quote: { type: "string", description: "Verbatim passage from the Content that supports the sentence" },
    },
    required: ["sentence", "quote"],
  },
};
SCHEMA_A.parameters.required = [...SCHEMA_A.parameters.required, "summary_evidence"];

// ---- B: existing summary ------------------------------------------------------
const SCHEMA_B = {
  name: "find_evidence",
  description: "Find a verbatim supporting passage for each numbered sentence",
  parameters: {
    type: "object",
    properties: {
      evidence: {
        type: "array",
        items: {
          type: "object",
          properties: {
            index: { type: "integer" },
            quote: { type: ["string", "null"], description: "Verbatim passage, or null when the page does not support the sentence" },
          },
          required: ["index", "quote"],
        },
      },
    },
    required: ["evidence"],
  },
};
const promptB = (pageText, sentences) => `Below is the text of a web page, then numbered sentences that summarize it.
For each sentence, copy one passage of at least ${MIN_QUOTE_WORDS} consecutive words, VERBATIM from the page text, that supports the sentence. Do not paraphrase, shorten or fix the passage.
If nothing on the page supports the sentence, return null for it. Do not stretch: a passage that only mentions the same topic does not support a claim.

Page text:
${pageText.slice(0, SEARCH_WINDOW)}

Sentences:
${sentences.map((s, i) => `${i + 1}. ${s}`).join("\n")}`;

// ---- run ------------------------------------------------------------------------
async function one(card) {
  const out = { card_id: card.card_id, source_url: card.source_url, page_chars: card.page_text.length };
  try {
    const title = card.page_title ?? card.card_title ?? "";
    const { result, model } = await router.structuredCompleteWithMeta(
      buildUnifiedPrompt(title, card.page_text) + EVIDENCE_RULE,
      SCHEMA_A,
      { maxTokens: 1_536, temperature: 0.3 }
    );
    const sentences = splitSentences(result.summary ?? "");
    const ev = Array.isArray(result.summary_evidence) ? result.summary_evidence : [];
    out.A = {
      model,
      summary: result.summary,
      sentences: sentences.map((sentence, i) => {
        const match = ev.find((e) => norm(e.sentence) === norm(sentence)) ?? ev[i];
        return { sentence, quote: match?.quote ?? null, ...check(match?.quote, card.page_text) };
      }),
    };
  } catch (err) {
    out.A = { error: String(err?.message ?? err) };
  }
  try {
    const sentences = splitSentences(card.existing_summary);
    const { result, model } = await router.structuredCompleteWithMeta(promptB(card.page_text, sentences), SCHEMA_B, {
      maxTokens: 1_024,
      temperature: 0,
    });
    const ev = Array.isArray(result.evidence) ? result.evidence : [];
    out.B = {
      model,
      summary: card.existing_summary,
      sentences: sentences.map((sentence, i) => {
        const quote = ev.find((e) => e.index === i + 1)?.quote ?? null;
        return { sentence, quote, model_said_none: quote === null, ...check(quote, card.page_text) };
      }),
    };
  } catch (err) {
    out.B = { error: String(err?.message ?? err) };
  }
  return out;
}

const results = [];
let next = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (;;) {
      const i = next++;
      if (i >= sample.cards.length) return;
      results[i] = await one(sample.cards[i]);
      process.stderr.write(`\r${results.filter(Boolean).length}/${sample.cards.length} cards`);
    }
  })
);
process.stderr.write("\n");

// ---- numbers --------------------------------------------------------------------
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");
function tally(arm) {
  const ok = results.filter((r) => r[arm] && !r[arm].error);
  const s = ok.flatMap((r) => r[arm].sentences);
  const g = s.filter((x) => x.grounded);
  const reasons = {};
  for (const x of s.filter((x) => !x.grounded)) reasons[x.reason] = (reasons[x.reason] ?? 0) + 1;
  return {
    cards: ok.length,
    errors: results.length - ok.length,
    sentences: s.length,
    grounded: g.length,
    grounded_pct: pct(g.length, s.length),
    grounded_in_prompt_window: g.filter((x) => x.in_prompt_window).length,
    cards_fully_grounded: ok.filter((r) => r[arm].sentences.length && r[arm].sentences.every((x) => x.grounded)).length,
    not_grounded_by_reason: reasons,
  };
}
const A = tally("A");
const B = tally("B");
const bNone = results.filter((r) => r.B && !r.B.error && r.B.sentences.some((x) => !x.grounded));

// Spot check: 20 grounded (sentence, quote) pairs from A, picked with a fixed seed.
let seed = 1848;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pool = results.flatMap((r) => (r.A?.sentences ?? []).filter((x) => x.grounded).map((x) => ({ card_id: r.card_id, ...x })));
const picks = [];
while (picks.length < Math.min(20, pool.length)) {
  const p = pool.splice(Math.floor(rand() * pool.length), 1)[0];
  picks.push(p);
}

await writeFile(
  path.join(HERE, "results.json"),
  JSON.stringify({ experiment: "LAB-1848", ran_at: new Date().toISOString(), summary: { A, B }, results }, null, 2)
);
await writeFile(
  path.join(HERE, "spotcheck.md"),
  picks.map((p, i) => `### ${i + 1}. ${p.card_id}\n- Sentence: ${p.sentence}\n- Quote: ${p.quote}\n- Supports? \n`).join("\n")
);
const report = `# LAB-1848 results

Sample: ${sample.cards.length} public link cards with a summary (${sample.cards_examined} examined; skipped ${JSON.stringify(sample.skipped)}).
Model: production fast tier via ProviderRouter. Grounded = quote of ${MIN_QUOTE_WORDS}+ words found in the page text after lowercasing, removing punctuation and collapsing whitespace.

| | Cards | Sentences | Grounded | Cards with every sentence grounded | Grounded quotes inside the first 4,000 chars |
|---|---:|---:|---:|---:|---:|
| A. Fresh summary + quote | ${A.cards} | ${A.sentences} | ${A.grounded} (${A.grounded_pct}) | ${A.cards_fully_grounded} | ${A.grounded_in_prompt_window} |
| B. Existing public summary | ${B.cards} | ${B.sentences} | ${B.grounded} (${B.grounded_pct}) | ${B.cards_fully_grounded} | ${B.grounded_in_prompt_window} |

Not grounded, by reason. A: ${JSON.stringify(A.not_grounded_by_reason)}. B: ${JSON.stringify(B.not_grounded_by_reason)}.
Errors: A ${A.errors}, B ${B.errors}.

## Existing summaries with an unsupported sentence (${bNone.length})

${bNone
  .map((r) => `- ${r.card_id} (${r.source_url}): ${r.B.sentences.filter((x) => !x.grounded).map((x) => `"${x.sentence}" [${x.reason}]`).join("; ")}`)
  .join("\n")}
`;
await writeFile(path.join(HERE, "report.md"), report);
console.log(report);
