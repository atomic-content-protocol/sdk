// LAB-1848 round 4 (needs ANTHROPIC_API_KEY): facts with receipts.
// The model extracts up to 12 facts per page (type, value, verbatim passage). Code checks:
//  1. the passage is on the page (exact, or snapped when >=80% aligned; else rejected);
//  2. every content word of the value is inside that passage.
// A hand spot check of 20 facts decides. Writes results4.json, report4.md, spotcheck4.md. Never prints the key.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SDK = fileURLToPath(new URL("../../packages", import.meta.url)); // this repo's built packages (npx turbo build)
const { ProviderRouter } = await import(`${SDK}/enrichment/dist/index.js`);
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Run with: node --env-file=<path to a .env that has it> run4.mjs");
  process.exit(1);
}
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "out"); // outputs, git-ignored
const sample = JSON.parse(await readFile(path.join(HERE, "sample.json"), "utf8"));
const router = ProviderRouter.fromConfig({ quality: "fast", anthropic: { apiKey: process.env.ANTHROPIC_API_KEY } });
const cards = sample.cards.filter((c) => !c.source_url.includes("maps.app.goo.gl") && !c.source_url.includes("instagram.com"));
const WINDOW = 12_000;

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


const STOP = new Set("the a an and or of in on at to for with by from is are was its it this that as".split(" "));
function valueInPassage(value, passage) {
  const have = new Set(normWords(passage));
  const want = normWords(value).filter((w) => !STOP.has(w));
  const missing = want.filter((w) => !have.has(w));
  return { ok: want.length > 0 && missing.length === 0, missing };
}

const TYPES = ["name", "what_it_is", "location", "hours", "price", "contact", "offering", "person", "date", "number", "other"];
const SCHEMA = {
  name: "extract_facts",
  description: "Facts stated on the page, each with the passage that states it",
  parameters: {
    type: "object",
    properties: {
      facts: {
        type: "array",
        maxItems: 12,
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: TYPES },
            value: { type: "string", description: "The fact, short, in the page's own words where possible" },
            passage: { type: "string", description: "Verbatim passage from the Content that states the fact" },
          },
          required: ["type", "value", "passage"],
        },
      },
    },
    required: ["facts"],
  },
};
const prompt = (title, text) => `Title: ${title.slice(0, 200)}
Content:
${text.slice(0, WINDOW)}

Extract up to 12 facts about this page's business or subject that a customer, or an AI assistant answering questions about it, would need to get right: what it is, location or address, opening hours, prices, contact details, main offerings, key people, dates (founded, opening, events) and key numbers.
For each fact give its type, the value, and a passage copied VERBATIM from the Content (no edits, no joining of separate passages, at least 3 words) that states it.
Only facts the Content states. Do not infer a city, state, date or number the Content does not say. Skip navigation, cookie and legal text. If the page states fewer facts, return fewer.`;

async function one(card) {
  const text = decode(card.page_text);
  const words = normWords(text.slice(0, WINDOW + 500));
  const pos = { 3: new Map(), 5: new Map() };
  for (const n of [3, 5]) grams(words, n).forEach((g, i) => (pos[n].get(g) ?? pos[n].set(g, []).get(g)).push(i));
  const page = { words, pos, hay: ` ${words.join(" ")} ` };
  const title = decode(card.page_title ?? card.card_title ?? "");
  try {
    const { result, model } = await router.structuredCompleteWithMeta(prompt(title, text), SCHEMA, { maxTokens: 2_048, temperature: 0 });
    const facts = (result.facts ?? []).map((f) => {
      const s = snap(f.passage, page);
      const v = s.accepted ? valueInPassage(f.value, f.passage) : { ok: false, missing: [] };
      return { ...f, passage_check: s.accepted ? s.kind : s.why, value_in_passage: v.ok, value_missing: v.missing, verified: s.accepted && v.ok };
    });
    return { card_id: card.card_id, source_url: card.source_url, model, facts };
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
const F = ok.flatMap((r) => r.facts.map((f) => ({ card_id: r.card_id, ...f })));
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");
const byType = {};
for (const f of F) {
  const t = (byType[f.type] ??= { facts: 0, verified: 0 });
  t.facts++;
  if (f.verified) t.verified++;
}
const summary = {
  cards: ok.length,
  errors: results.length - ok.length,
  facts: F.length,
  avg_facts_per_card: +(F.length / Math.max(1, ok.length)).toFixed(1),
  cards_with_no_facts: ok.filter((r) => r.facts.length === 0).length,
  passages_exact: F.filter((f) => f.passage_check === "exact").length,
  passages_snapped: F.filter((f) => f.passage_check === "snapped").length,
  passages_rejected: F.filter((f) => f.passage_check !== "exact" && f.passage_check !== "snapped").length,
  verified: F.filter((f) => f.verified).length,
  by_type: byType,
};

let seed = 1848;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pool = F.filter((f) => f.verified);
const picks = [];
while (picks.length < Math.min(20, pool.length)) picks.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);

await writeFile(path.join(HERE, "results4.json"), JSON.stringify({ experiment: "LAB-1848 round 4 facts", ran_at: new Date().toISOString(), summary, results }, null, 2));
await writeFile(path.join(HERE, "spotcheck4.md"), picks.map((p, i) => `### ${i + 1}. ${p.card_id} [${p.type}]\n- Value: ${p.value}\n- Passage: ${p.passage}\n`).join("\n"));
const report = `# LAB-1848 round 4: facts with receipts

${summary.cards} cards (${summary.errors} errors). ${summary.facts} facts, ${summary.avg_facts_per_card} per card; ${summary.cards_with_no_facts} cards with none.

| | Count | Share |
|---|---:|---:|
| Passage on the page (exact / snapped / rejected) | ${summary.passages_exact} / ${summary.passages_snapped} / ${summary.passages_rejected} | ${pct(summary.passages_exact + summary.passages_snapped, summary.facts)} on page |
| Fact verified (passage on page, and every word of the value inside it) | ${summary.verified} / ${summary.facts} | ${pct(summary.verified, summary.facts)} |

| Type | Facts | Verified |
|---|---:|---:|
${Object.entries(byType).sort((a, b) => b[1].facts - a[1].facts).map(([t, v]) => `| ${t} | ${v.facts} | ${v.verified} (${pct(v.verified, v.facts)}) |`).join("\n")}

## Not verified

${F.filter((f) => !f.verified).map((f) => `- ${f.card_id.slice(0, 8)} [${f.type}] "${f.value}" — ${f.passage_check === "exact" || f.passage_check === "snapped" ? `value words not in passage: ${f.value_missing.join(", ")}` : `passage ${f.passage_check}`}`).join("\n")}
`;
await writeFile(path.join(HERE, "report4.md"), report);
console.log(report);
