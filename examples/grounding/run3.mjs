// LAB-1848 round 3 (needs ANTHROPIC_API_KEY): extract first, then write.
//  1. The model picks 4-8 passages from the (entity-decoded) page, verbatim. Code snaps each to the page or rejects it.
//  2. A second call writes the 2-sentence summary from ONLY the accepted passages (plus the page title),
//     never seeing the page, and each sentence names the passages it used.
// Checks: passages exact on page; every content word of a sentence present in its cited passages (proxy);
// hand spot check of 20 sentences is the real measure. Writes results3.json, report3.md, spotcheck3.md.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SDK = fileURLToPath(new URL("../../packages", import.meta.url)); // this repo's built packages (npx turbo build)
const { ProviderRouter } = await import(`${SDK}/enrichment/dist/index.js`);
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Run with: node --env-file=<path to a .env that has it> run3.mjs");
  process.exit(1);
}
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "out"); // outputs, git-ignored
const sample = JSON.parse(await readFile(path.join(HERE, "sample.json"), "utf8"));
const router = ProviderRouter.fromConfig({ quality: "fast", anthropic: { apiKey: process.env.ANTHROPIC_API_KEY } });
const cards = sample.cards.filter((c) => !c.source_url.includes("maps.app.goo.gl") && !c.source_url.includes("instagram.com"));

// ---- text helpers (same as round 2) ---------------------------------------------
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
  decode(s).normalize("NFKC").toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
const grams = (w, n) => Array.from({ length: Math.max(0, w.length - n + 1) }, (_, i) => w.slice(i, i + n).join(" "));

const MIN_PASSAGE_WORDS = 3;
function snap(quote, page) {
  const q = normWords(quote);
  if (q.length < MIN_PASSAGE_WORDS) return { accepted: false, why: `under ${MIN_PASSAGE_WORDS} words` };
  if (page.hay.includes(` ${q.join(" ")} `)) return { accepted: true, kind: "exact", span: q.join(" ") };
  const n = q.length >= 5 ? 5 : 3;
  const qg = grams(q, n);
  const votes = new Map();
  qg.forEach((g, i) => {
    for (const pos of page.pos[n].get(g) ?? []) votes.set(pos - i, (votes.get(pos - i) ?? 0) + 1);
  });
  let best = null;
  for (const [off, v] of votes) if (!best || v > best.v) best = { off, v };
  if (!best || best.v / qg.length < 0.8) return { accepted: false, why: "not on page" };
  const start = Math.max(0, best.off);
  return { accepted: true, kind: "snapped", span: page.words.slice(start, start + q.length).join(" ") };
}

// Proxy: share of a sentence's content words found in its cited passages (light plural folding).
const STOP = new Set(
  "the a an this that these those it its they their them there he she his her we our you your is are was were be been being has have had with and or but for of in on at to from by as into over its also can may such like including include includes offer offers offering provides provide providing features feature featuring well more most other various its which who whom whose what where when while than then both each any all".split(" ")
);
const fold = (w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w);
function coverage(sentence, passages) {
  const have = new Set(passages.flatMap((p) => normWords(p).map(fold)));
  const want = normWords(sentence).filter((w) => w.length >= 3 && !STOP.has(w)).map(fold);
  const missing = want.filter((w) => !have.has(w));
  return { share: want.length ? 1 - missing.length / want.length : 1, missing };
}

// ---- prompts ----------------------------------------------------------------------
const EXTRACT = {
  name: "pick_passages",
  description: "Pick the passages a summary of this page should be written from",
  parameters: {
    type: "object",
    properties: { passages: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 8 } },
    required: ["passages"],
  },
};
const extractPrompt = (title, text) => `Title: ${title.slice(0, 200)}
Content:
${text.slice(0, 4_000)}

Pick 4 to 8 passages from the Content that together say what this page is and what it offers: who or what it is, where, the main offerings, and any key facts (numbers, dates, names).
Copy each passage VERBATIM from the Content: no edits, no joining of separate passages. A passage may be a whole sentence or a short phrase such as a list item, but at least ${MIN_PASSAGE_WORDS} words.`;

const WRITE = {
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
            passages: { type: "array", items: { type: "integer" }, minItems: 1, description: "Numbers of the passages this sentence uses" },
          },
          required: ["sentence", "passages"],
        },
      },
    },
    required: ["sentences"],
  },
};
const writePrompt = (title, passages) => `Write a summary of a web page in exactly 2 sentences, max 500 characters in total, starting with the subject.
You may use ONLY the facts in the numbered passages below. Do not add anything they do not say: no locations, dates, numbers, names, products or qualities that are not in a passage, and no inference from general knowledge. Paraphrasing is fine. For each sentence, list the numbers of the passages it uses.

0. (page title) ${title}
${passages.map((p, i) => `${i + 1}. ${p}`).join("\n")}`;

async function one(card) {
  const text = decode(card.page_text);
  const words = normWords(text);
  const pos = { 3: new Map(), 5: new Map() };
  for (const n of [3, 5]) grams(words, n).forEach((g, i) => (pos[n].get(g) ?? pos[n].set(g, []).get(g)).push(i));
  const page = { words, pos, hay: ` ${words.join(" ")} ` };
  const title = decode(card.page_title ?? card.card_title ?? "");
  try {
    const ex = await router.structuredCompleteWithMeta(extractPrompt(title, text), EXTRACT, { maxTokens: 1_536, temperature: 0 });
    const picked = (ex.result.passages ?? []).map((p) => ({ passage: p, ...snap(p, page) }));
    const accepted = picked.filter((p) => p.accepted);
    if (accepted.length === 0) return { card_id: card.card_id, picked, error: "no accepted passages" };
    const wr = await router.structuredCompleteWithMeta(writePrompt(title, accepted.map((p) => p.passage)), WRITE, { maxTokens: 1_024, temperature: 0.3 });
    const evidence = (i) => (i === 0 ? title : accepted[i - 1]?.passage);
    const sentences = (wr.result.sentences ?? []).map((s) => {
      const cited = (s.passages ?? []).map(evidence).filter(Boolean);
      return { sentence: s.sentence, cited: s.passages, cited_text: cited, ...coverage(s.sentence, cited) };
    });
    return {
      card_id: card.card_id,
      source_url: card.source_url,
      model: wr.model,
      picked,
      summary: sentences.map((s) => s.sentence).join(" "),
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

const ok = results.filter((r) => !r.error);
const S = ok.flatMap((r) => r.sentences);
const P = results.flatMap((r) => r.picked ?? []);
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");
const avg = (xs) => Math.round(xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length));
const summary = {
  cards: ok.length,
  errors: results.length - ok.length,
  passages: P.length,
  passages_exact: P.filter((p) => p.kind === "exact").length,
  passages_snapped: P.filter((p) => p.kind === "snapped").length,
  passages_rejected: P.filter((p) => !p.accepted).length,
  sentences: S.length,
  sentences_all_words_cited: S.filter((s) => s.missing.length === 0).length,
  sentences_90pct_words_cited: S.filter((s) => s.share >= 0.9).length,
  avg_summary_chars: avg(ok.map((r) => r.summary.length)),
};

let seed = 1848;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pool = ok.flatMap((r) => r.sentences.map((s) => ({ card_id: r.card_id, ...s })));
const picks = [];
while (picks.length < Math.min(20, pool.length)) picks.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);

await writeFile(path.join(HERE, "results3.json"), JSON.stringify({ experiment: "LAB-1848 round 3", ran_at: new Date().toISOString(), summary, results }, null, 2));
await writeFile(
  path.join(HERE, "spotcheck3.md"),
  picks.map((p, i) => `### ${i + 1}. ${p.card_id}\n- Sentence: ${p.sentence}\n${p.cited_text.map((t) => `- Passage: ${t}`).join("\n")}\n- Words not in passages: ${p.missing.join(", ") || "none"}\n`).join("\n")
);
const report = `# LAB-1848 round 3: extract, then write

${summary.cards} cards (${summary.errors} errors).

| | Count | Share |
|---|---:|---:|
| Passages exact / snapped / rejected | ${summary.passages_exact} / ${summary.passages_snapped} / ${summary.passages_rejected} of ${summary.passages} | ${pct(summary.passages_rejected, summary.passages)} rejected |
| Sentences whose every content word is in its cited passages | ${summary.sentences_all_words_cited} / ${summary.sentences} | ${pct(summary.sentences_all_words_cited, summary.sentences)} |
| Sentences with 90%+ of content words in cited passages | ${summary.sentences_90pct_words_cited} / ${summary.sentences} | ${pct(summary.sentences_90pct_words_cited, summary.sentences)} |

Average summary length: ${summary.avg_summary_chars} chars (round 2: 341).
Errors: ${results.filter((r) => r.error).map((r) => `${r.card_id.slice(0, 8)} ${r.error}`).join("; ") || "none"}

## Sentences with words not in their passages (paraphrase shows up here too; the spot check decides)

${S.filter((s) => s.share < 0.9).map((s) => `- (${Math.round(100 * s.share)}%) "${s.sentence}" missing: ${s.missing.join(", ")}`).join("\n")}
`;
await writeFile(path.join(HERE, "report3.md"), report);
console.log(report);
