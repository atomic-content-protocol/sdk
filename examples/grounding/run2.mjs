// LAB-1848 round 2 (needs ANTHROPIC_API_KEY). Same sample, minus pages that are not the page.
// Changes from round 1:
//  - page text is entity-decoded before the model sees it and before checking (LAB-1849 is the SDK fix);
//  - the model may give 1-4 quotes per sentence and is told to state only facts it can quote;
//  - code snaps each quote to the exact page span (or rejects it), instead of trusting the model to copy;
//  - a mechanical fact check: every number and proper name in a sentence must appear in its accepted quotes.
// Writes results2.json, report2.md and spotcheck2.md next to this file. Never prints the key.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SDK = fileURLToPath(new URL("../../packages", import.meta.url)); // this repo's built packages (npx turbo build)
const { ProviderRouter, UNIFIED_SCHEMA, buildUnifiedPrompt } = await import(`${SDK}/enrichment/dist/index.js`);
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Run with: node --env-file=<path to a .env that has it> run2.mjs");
  process.exit(1);
}

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "out"); // outputs, git-ignored
const sample = JSON.parse(await readFile(path.join(HERE, "sample.json"), "utf8"));
const round1 = JSON.parse(await readFile(path.join(HERE, "results.json"), "utf8")).results;
const router = ProviderRouter.fromConfig({ quality: "fast", anthropic: { apiKey: process.env.ANTHROPIC_API_KEY } });

const isInvalid = (c) => c.source_url.includes("maps.app.goo.gl") || c.source_url.includes("instagram.com");
const cards = sample.cards.filter((c) => !isInvalid(c));

// ---- text helpers -------------------------------------------------------------
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026", reg: "\u00ae", copy: "\u00a9", trade: "\u2122", middot: "\u00b7", bull: "\u2022", eacute: "\u00e9" };
const decodeOnce = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
const decode = (s) => decodeOnce(decodeOnce(s ?? ""));
const normWords = (s) =>
  decode(s)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
const grams = (w, n = 5) => Array.from({ length: Math.max(0, w.length - n + 1) }, (_, i) => w.slice(i, i + n).join(" "));

// Snap a model quote to the page: exact span, or the best-aligned span when >=80% of its 5-word runs land there.
function snap(quote, page) {
  const q = normWords(quote);
  if (q.length < 5) return { accepted: false, why: "under 5 words" };
  const hay = ` ${page.words.join(" ")} `;
  if (hay.includes(` ${q.join(" ")} `)) return { accepted: true, kind: "exact", span: q.join(" ") };
  const qg = grams(q);
  const votes = new Map();
  qg.forEach((g, i) => {
    for (const pos of page.gramPos.get(g) ?? []) votes.set(pos - i, (votes.get(pos - i) ?? 0) + 1);
  });
  let best = null;
  for (const [off, v] of votes) if (!best || v > best.v) best = { off, v };
  if (!best || best.v / qg.length < 0.8) return { accepted: false, why: `not on page (${best ? (best.v / qg.length).toFixed(2) : "0.00"})` };
  const start = Math.max(0, best.off);
  return { accepted: true, kind: "snapped", span: page.words.slice(start, start + q.length).join(" ") };
}

// Facts a sentence asserts that its quotes must carry: numbers, and capitalised names not at the start.
const STOP = new Set("the a an this that these those it its they their there he she his her we our you your is are was were be with and or for of in on at to from by as into over".split(" "));
function facts(sentence) {
  const out = new Set();
  for (const m of decode(sentence).matchAll(/\d[\d,.]*/g)) out.add(normWords(m[0]).join(" "));
  const tokens = decode(sentence).split(/\s+/);
  tokens.forEach((t, i) => {
    const w = t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!w || i === 0) return;
    if (/^\p{Lu}/u.test(w) && !STOP.has(w.toLowerCase())) out.add(normWords(w).join(" "));
  });
  return [...out].filter(Boolean);
}

// ---- prompt -------------------------------------------------------------------
const RULE = `
6. Evidence. Only state facts you can quote from the Content. For each summary sentence give 1 to 4 quotes, each copied VERBATIM from the Content: at least 5 consecutive words, no edits, no joining of separate passages. Every name, number, date, product and feature in a sentence must appear inside one of that sentence's quotes. If you cannot quote a fact, leave it out of the summary. Put the summary's sentences, in order and exactly as written, in summary_evidence.`;
const SCHEMA = structuredClone(UNIFIED_SCHEMA);
SCHEMA.parameters.properties.summary_evidence = {
  type: "array",
  description: "One entry per summary sentence, in order",
  items: {
    type: "object",
    properties: {
      sentence: { type: "string" },
      quotes: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 4 },
    },
    required: ["sentence", "quotes"],
  },
};
SCHEMA.parameters.required = [...SCHEMA.parameters.required, "summary_evidence"];

async function one(card) {
  const text = decode(card.page_text);
  const words = normWords(text);
  const gramPos = new Map();
  grams(words).forEach((g, i) => {
    if (!gramPos.has(g)) gramPos.set(g, []);
    gramPos.get(g).push(i);
  });
  const page = { words, gramPos };
  try {
    const title = decode(card.page_title ?? card.card_title ?? "");
    const { result, model } = await router.structuredCompleteWithMeta(buildUnifiedPrompt(title, text) + RULE, SCHEMA, {
      maxTokens: 2_048,
      temperature: 0.3,
    });
    const ev = Array.isArray(result.summary_evidence) ? result.summary_evidence : [];
    const sentences = ev.map((e) => {
      const quotes = (Array.isArray(e.quotes) ? e.quotes : []).map((q) => ({ quote: q, ...snap(q, page) }));
      const accepted = quotes.filter((q) => q.accepted);
      const carried = ` ${accepted.map((q) => q.span).join(" | ")} `;
      const f = facts(e.sentence);
      const missing = f.filter((x) => !carried.includes(` ${x} `));
      return { sentence: e.sentence, quotes, facts: f, facts_missing: missing, backed: accepted.length > 0 && missing.length === 0 };
    });
    const joined = normWords(ev.map((e) => e.sentence).join(" ")).join(" ");
    return {
      card_id: card.card_id,
      source_url: card.source_url,
      model,
      summary: result.summary,
      summary_matches_sentences: joined === normWords(result.summary).join(" "),
      sentences,
    };
  } catch (err) {
    return { card_id: card.card_id, error: String(err?.message ?? err) };
  }
}

const results = [];
let next = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (;;) {
      const i = next++;
      if (i >= cards.length) return;
      results[i] = await one(cards[i]);
      process.stderr.write(`\r${results.filter(Boolean).length}/${cards.length} cards`);
    }
  })
);
process.stderr.write("\n");

// ---- numbers --------------------------------------------------------------------
const ok = results.filter((r) => !r.error);
const S = ok.flatMap((r) => r.sentences);
const Q = S.flatMap((s) => s.quotes);
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");
const F = S.flatMap((s) => s.facts);
const Fm = S.flatMap((s) => s.facts_missing);
const avg = (xs) => Math.round(xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length));
const r1 = new Map(round1.map((r) => [r.card_id, r]));
const len = {
  round2: avg(ok.map((r) => (r.summary ?? "").length)),
  round1: avg(ok.map((r) => (r1.get(r.card_id)?.A?.summary ?? "").length)),
  existing: avg(ok.map((r) => (cards.find((c) => c.card_id === r.card_id)?.existing_summary ?? "").length)),
};
const summary = {
  cards: ok.length,
  errors: results.length - ok.length,
  sentences: S.length,
  sentences_backed: S.filter((s) => s.backed).length,
  cards_fully_backed: ok.filter((r) => r.sentences.length && r.sentences.every((s) => s.backed)).length,
  quotes: Q.length,
  quotes_exact: Q.filter((q) => q.kind === "exact").length,
  quotes_snapped: Q.filter((q) => q.kind === "snapped").length,
  quotes_rejected: Q.filter((q) => !q.accepted).length,
  facts: F.length,
  facts_missing: Fm.length,
  summaries_not_matching_sentences: ok.filter((r) => !r.summary_matches_sentences).length,
  avg_summary_chars: len,
};

let seed = 1848;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pool = ok.flatMap((r) => r.sentences.filter((s) => s.backed).map((s) => ({ card_id: r.card_id, ...s })));
const picks = [];
while (picks.length < Math.min(20, pool.length)) picks.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);

await writeFile(path.join(HERE, "results2.json"), JSON.stringify({ experiment: "LAB-1848 round 2", ran_at: new Date().toISOString(), summary, results }, null, 2));
await writeFile(
  path.join(HERE, "spotcheck2.md"),
  picks.map((p, i) => `### ${i + 1}. ${p.card_id}\n- Sentence: ${p.sentence}\n${p.quotes.filter((q) => q.accepted).map((q) => `- Quote (${q.kind}): ${q.span}`).join("\n")}\n`).join("\n")
);
const report = `# LAB-1848 round 2

${summary.cards} cards (${summary.errors} errors). Page text entity-decoded. Quotes snapped to the page in code.

| | Count | Share |
|---|---:|---:|
| Sentences backed (an accepted quote, and every number and name inside the quotes) | ${summary.sentences_backed} / ${summary.sentences} | ${pct(summary.sentences_backed, summary.sentences)} |
| Cards with every sentence backed | ${summary.cards_fully_backed} / ${summary.cards} | ${pct(summary.cards_fully_backed, summary.cards)} |
| Quotes exact / snapped / rejected | ${summary.quotes_exact} / ${summary.quotes_snapped} / ${summary.quotes_rejected} of ${summary.quotes} | ${pct(summary.quotes_rejected, summary.quotes)} rejected |
| Facts (numbers, names) not inside a quote | ${summary.facts_missing} / ${summary.facts} | ${pct(summary.facts_missing, summary.facts)} |
| Summaries whose sentences do not reassemble the summary | ${summary.summaries_not_matching_sentences} | |

Average summary length (chars): round 2 ${len.round2}, round 1 ${len.round1}, existing ${len.existing}.

## Sentences not backed

${ok
  .flatMap((r) => r.sentences.filter((s) => !s.backed).map((s) => `- ${r.card_id.slice(0, 8)}: "${s.sentence}" — ${s.quotes.some((q) => q.accepted) ? `missing ${JSON.stringify(s.facts_missing)}` : `no accepted quote (${s.quotes.map((q) => q.why ?? q.kind).join(", ")})`}`))
  .join("\n")}
`;
await writeFile(path.join(HERE, "report2.md"), report);
console.log(report);
