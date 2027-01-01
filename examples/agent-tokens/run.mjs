// Agent token benchmark (LAB-1896): the same questions answered from raw HTML, plain markdown, and facts-first.
//   node run.mjs --data <folder> --pages <pages.json> --facts <fact-sheet.json> --dry-run    no calls, no key
//   node --env-file=<.env> run.mjs ... --count                 free token counts, for an exact dry run
//   node --env-file=<.env> run.mjs ... --run --cap 3           the paid run; run it again to resume
//   node run.mjs ... --report                                  grade and tabulate what is saved
// Add --with-text for a fourth arm, the SDK's plain-text extraction.
// Questions, pages and results stay in the data folder: they name the client. Never commit them.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  ANSWER_SCHEMA,
  ARMS,
  askQuestion,
  Budget,
  CapReached,
  claim,
  cleanQuote,
  EFFORT,
  expectedCalls,
  GROUPS,
  goldPiece,
  gradeAnswer,
  gradeQuote,
  MAX_TOKENS,
  MODEL,
  pickPages,
  pieces,
  priceUsd,
  SYSTEM,
  statesGold,
  summarize,
  TEXT_ARM,
  TOP_K,
  toMarkdown,
  visibleText,
} from "./lib.mjs";

const SDK = fileURLToPath(new URL("../../packages", import.meta.url));
const { computeTokenCounts, extractPageFromHtml, isStatedIn, verifyReceipt } = await import(`${SDK}/core/dist/index.js`);
const { groundedSummary } = await import(`${SDK}/enrichment/dist/index.js`);

const { values: args } = parseArgs({
  options: {
    data: { type: "string" },
    pages: { type: "string" },
    facts: { type: "string" },
    cap: { type: "string" },
    "dry-run": { type: "boolean" },
    count: { type: "boolean" },
    run: { type: "boolean" },
    report: { type: "boolean" },
    "with-text": { type: "boolean" },
  },
});
const mode = ["dry-run", "count", "run", "report"].filter((m) => args[m]);
if (!args.data || !args.pages || !args.facts || mode.length !== 1) {
  console.error("Needs --data, --pages, --facts and exactly one of --dry-run, --count, --run, --report.");
  process.exit(1);
}
const cap = Number(args.cap);
if (args.run && !(cap > 0)) {
  console.error("--run needs --cap <dollars>.");
  process.exit(1);
}
const repo = fileURLToPath(new URL("../..", import.meta.url));
if (!path.relative(repo, path.resolve(args.data)).startsWith("..")) {
  console.error("--data is inside this public repo. Keep client data outside it.");
  process.exit(1);
}
const arms = args["with-text"] ? [...ARMS, TEXT_ARM] : ARMS;
const file = (name) => path.join(args.data, name);
const readJson = async (p, fallback) => (existsSync(p) || fallback === undefined ? JSON.parse(await readFile(p, "utf8")) : fallback);
const saveJson = async (name, value) => {
  await writeFile(file(`${name}.part`), JSON.stringify(value, null, 2)); // never leaves half a file behind
  await rename(file(`${name}.part`), file(name));
};
const money = (usd) => `$${usd.toFixed(4)}`;

// ---- inputs ------------------------------------------------------------------------------------
const questionsText = await readFile(file("questions.json"), "utf8");
const questions = JSON.parse(questionsText).questions;
const htmlIndex = await readJson(file("html-index.json"));
const sheet = (await readJson(args.facts)).results;
const sheetText = new Map((await readJson(args.pages)).pages.map((p) => [p.url, p.text])); // what the facts were read from
const summaries = await readJson(file("summaries.json"), { usd: 0, pages: {} });

const pages = await Promise.all(
  htmlIndex.map(async (entry) => {
    const html = await readFile(file(path.join("html", entry.file)), "utf8");
    const { text, title } = extractPageFromHtml(html, entry.url);
    return {
      url: entry.url,
      fetchedAt: entry.fetched_at,
      title,
      text,
      html,
      markdown: toMarkdown(html, entry.url),
      visible: visibleText(html),
      facts: sheet.find((r) => r.url === entry.url)?.facts ?? [],
      summary: summaries.pages[entry.url] ?? null,
    };
  })
);
const pageOf = new Map(pages.map((p) => [p.url, p]));
const plans = questions.map((q) => ({ q, picked: pickPages(q.question, pages).map((url) => pageOf.get(url)) }));

// Everything that could change an answer or its grade. Saved results from other inputs are never mixed in.
const fingerprint = createHash("sha256")
  .update(JSON.stringify([MODEL, EFFORT, MAX_TOKENS, SYSTEM, ANSWER_SCHEMA, questionsText]))
  .update(JSON.stringify(pages.map((p) => [p.url, p.html, p.markdown, p.facts])))
  .digest("hex");

/** Problems in the question set itself. The run does not start while there is one. */
function checkInputs() {
  const problems = [];
  const ids = new Set();
  for (const q of questions) {
    const bad = (why) => problems.push(`${q.id}: ${why}`);
    if (ids.has(q.id)) bad("id used twice");
    ids.add(q.id);
    if (!GROUPS.includes(q.group)) bad(`unknown group ${q.group}`);
    if (q.group === "none") continue;
    if (!statesGold(q.gold, q.evidence)) bad("the evidence passage does not state the gold value");
    const evidence = { found: true, page: 1, quote: q.evidence };
    for (const url of q.pages) {
      const page = pageOf.get(url);
      const on = (visible) => gradeQuote(q, evidence, [{ url, visible }], page.fetchedAt).states;
      if (!page) bad(`no such page ${url}`);
      else if (!on(page.visible)) bad(`evidence not on ${url}`);
      else if (!on(cleanQuote(page.markdown))) bad(`evidence lost in the markdown of ${url}`);
      else if (!on(page.text)) bad(`evidence lost in the extracted text of ${url}`);
    }
    // A fact covers the question when it states the gold value and comes from the same passage.
    const samePassage = (a, b) => isStatedIn(a, b) || isStatedIn(b, a);
    const inSheet = q.pages.some((url) =>
      pageOf
        .get(url)
        ?.facts.some((f) => statesGold(q.gold, `${f.value} ${f.receipt.quote}`) && samePassage(f.receipt.quote, q.evidence))
    );
    if (q.group === "sheet" && !inSheet) bad("no fact in the sheet states it");
    if (q.group === "page" && inSheet) bad("a fact in the sheet states it");
  }
  const receipts = pages.flatMap((p) => p.facts.map((f) => verifyReceipt(f.receipt, sheetText.get(p.url)).ok));
  const broken = receipts.filter((ok) => !ok).length;
  if (broken) problems.push(`${broken} fact receipts do not verify`);
  return problems;
}

// ---- tokens --------------------------------------------------------------------------------------
// Without counts from the API, cl100k times 1.75: measured against Haiku 5.5's own usage on 45 pages of the sheet run.
const PER_CL100K = 1.75;
const counted = await readJson(file("token-counts.json"), {});
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 24);
const estimates = new Map();
let fromApi = 0;
async function prepareCounts(texts) {
  for (const text of new Set(texts)) {
    const exact = counted[sha(text)];
    if (exact !== undefined) fromApi++;
    estimates.set(text, exact ?? Math.ceil((await computeTokenCounts(text)).cl100k * PER_CL100K));
  }
}
const allPieces = plans.flatMap(({ picked }) => arms.flatMap((arm) => pieces(arm, picked)));
const fixed = [SYSTEM, JSON.stringify(ANSWER_SCHEMA), ...questions.map((q) => q.question)];

async function anthropic() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("ANTHROPIC_API_KEY is not set. Run with: node --env-file=<path to a .env that has it> run.mjs");
    process.exit(1);
  }
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  return new Anthropic({ maxRetries: 3, timeout: 180_000 });
}

// ---- modes ---------------------------------------------------------------------------------------
const problems = checkInputs();
if (problems.length) {
  console.error(`Question set has ${problems.length} problem(s):\n${problems.join("\n")}`);
  process.exit(1);
}

if (args.count) {
  const client = await anthropic();
  for (const text of new Set([...fixed, ...allPieces])) {
    if (counted[sha(text)] !== undefined) continue;
    const { input_tokens } = await client.messages.countTokens({ model: MODEL, messages: [{ role: "user", content: text }] });
    counted[sha(text)] = input_tokens;
    await saveJson("token-counts.json", counted);
  }
  console.log(`${Object.keys(counted).length} texts counted with ${MODEL}'s tokenizer (free). Now run --dry-run.`);
}

if (args["dry-run"]) {
  await prepareCounts([...fixed, ...allPieces]);
  const tokens = (text) => estimates.get(text);
  const OUT = 400; // a short JSON answer plus a little thinking
  const SUMMARY_IN = 2_400; // two calls per page: a 4,000-character window, then the picked passages
  const SUMMARY_OUT = 700;
  const per = (n) => String(n).padStart(3);
  console.log(`Model ${MODEL}, effort ${EFFORT}. ${questions.length} questions over ${pages.length} pages.`);
  for (const g of GROUPS) {
    const mine = plans.filter((p) => p.q.group === g);
    const hit = mine.filter(({ q, picked }) => q.pages?.some((url) => picked.some((p) => p.url === url))).length;
    console.log(`  ${g.padEnd(6)}${per(mine.length)} questions${g === "none" ? "" : `, answer page among the ${TOP_K} picked for ${hit}`}`);
  }
  console.log(`Token counts: ${fromApi} of ${estimates.size} texts from the API, the rest estimated (cl100k x ${PER_CL100K}).`);
  let total = 0;
  let worst = 0;
  for (const arm of arms) {
    const cost = { expected: 0, worst: 0, input: 0, calls: 0 };
    const byGroup = Object.fromEntries(GROUPS.map((g) => [g, 0]));
    for (const { q, picked } of plans) {
      const material = pieces(arm, picked);
      const likely = expectedCalls(q.question, material, goldPiece(arm, q, picked.map((p) => p.url)), tokens, OUT);
      cost.expected += likely.reduce((n, c) => n + c.usd, 0);
      cost.input += likely.reduce((n, c) => n + c.input_tokens, 0);
      byGroup[q.group] += likely.reduce((n, c) => n + c.input_tokens, 0);
      cost.calls += likely.length;
      cost.worst += expectedCalls(q.question, material, Number.POSITIVE_INFINITY, tokens, OUT).reduce((n, c) => n + c.usd, 0);
    }
    total += cost.expected;
    worst += cost.worst;
    const split = GROUPS.map((g) => `${g} ${byGroup[g].toLocaleString("en")}`).join(", ");
    console.log(`${arm.padEnd(9)} expected ${money(cost.expected)}, every piece read ${money(cost.worst)}, ${cost.calls} calls, ${cost.input.toLocaleString("en")} input tokens (${split})`);
  }
  const left = pages.filter((p) => !(p.url in summaries.pages)).length;
  const build = left * (priceUsd(SUMMARY_IN, SUMMARY_OUT) + priceUsd(SUMMARY_IN / 3, SUMMARY_OUT));
  const built = sheet.reduce((n, r) => n + priceUsd(r.usage.input_tokens, r.usage.output_tokens), 0);
  console.log(`summaries expected ${money(build)} for ${left} pages not summarised yet (one-off; the fact sheet itself cost ${money(built)})`);
  console.log(`TOTAL     expected ${money(total + build)}, every piece read ${money(worst + build)}. No calls were made.`);
}

if (args.run) {
  const results = await readJson(file("results.json"), { fingerprint, spent_usd: 0, rows: [] });
  if (results.fingerprint !== fingerprint) {
    console.error("results.json was made from other questions, pages or prompts. Move it away to start again.");
    process.exit(1);
  }
  const client = await anthropic();
  const budget = new Budget(cap, results.spent_usd);
  const record = async (usd) => {
    budget.add(usd);
    results.spent_usd = budget.spent;
    await saveJson("results.json", results); // after every call, so a crash never forgets money
  };
  const create = async (params) => {
    const text = JSON.stringify([params.system, params.messages, params.output_config]);
    // 2.2 tokens per cl100k token is well above anything measured; the reserve must not be too low.
    const reserve = priceUsd(Math.ceil((await computeTokenCounts(text)).cl100k * 2.2), params.max_tokens);
    budget.check(reserve);
    let res;
    try {
      res = await client.messages.create(params);
    } catch (err) {
      // A refused request (4xx, 5xx) is not billed. A lost connection may be, so it is counted in full.
      if (!err?.status) await record(reserve);
      throw err;
    }
    const usd = priceUsd(res.usage.input_tokens, res.usage.output_tokens);
    await record(usd);
    if (res.model !== MODEL) throw new Error(`Served by ${res.model}, not ${MODEL}`);
    return {
      content: res.content,
      text: res.content.filter((b) => b.type === "text").map((b) => b.text).join(""),
      stop_reason: res.stop_reason,
      usage: res.usage,
      usd,
    };
  };
  const ask = (messages) =>
    create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: SYSTEM,
      messages,
      output_config: { effort: EFFORT, format: { type: "json_schema", schema: ANSWER_SCHEMA } },
    });

  // The ACO's summary, written by the SDK's own groundedSummary. A one-off cost, kept apart from the arms.
  const { toAnthropicOutputSchema } = await import(`${SDK}/enrichment/dist/providers/anthropic.provider.js`);
  const provider = {
    name: MODEL,
    model: MODEL,
    async structuredComplete(prompt, schema) {
      const res = await create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system: `Respond with a single JSON object for "${schema.name}": ${schema.description}.`,
        messages: [{ role: "user", content: prompt }],
        output_config: { effort: "low", format: { type: "json_schema", schema: toAnthropicOutputSchema(schema.parameters) } },
      });
      summaries.usd += res.usd;
      try {
        return JSON.parse(res.text);
      } catch {
        return {}; // refused or cut off: groundedSummary then writes no summary for this page
      }
    },
  };

  try {
    for (const page of pages) {
      if (page.url in summaries.pages) continue;
      const made = await groundedSummary(page.text, page.title ?? "", provider, { url: page.url, readAt: page.fetchedAt });
      page.summary = summaries.pages[page.url] = made?.summary ?? null;
      await saveJson("summaries.json", summaries);
    }
    // One question in every arm before the next question, so a run that stops early is still balanced.
    for (const { q, picked } of plans) {
      for (const arm of arms) {
        if (results.rows.some((r) => r.id === q.id && r.arm === arm)) continue;
        const answer = await askQuestion(q.question, pieces(arm, picked), ask);
        results.rows.push({ id: q.id, group: q.group, arm, ...answer, answered_at: new Date().toISOString() });
        await saveJson("results.json", results);
        process.stderr.write(`\r${results.rows.length} of ${questions.length * arms.length} answers, ${money(budget.spent)} spent`);
      }
    }
    process.stderr.write("\n");
  } catch (err) {
    process.stderr.write("\n");
    console.error(err instanceof CapReached ? err.message : `Stopped: ${err?.message ?? err}. Saved; run again to resume.`);
    process.exitCode = 1;
  }
}

if (args.report || args.run) {
  const results = await readJson(file("results.json"), null);
  if (!results) {
    console.error("No results.json yet.");
    process.exit(1);
  }
  const judged = await readJson(file("judged.json"), {}); // { "<id>/<arm>": "right" | "wrong" }, filled in by a person
  const rows = results.rows.map((row) => {
    const { q, picked } = plans.find((p) => p.q.id === row.id);
    const grade = gradeAnswer(q, row);
    const verdict = grade.verdict === "check" ? (judged[`${row.id}/${row.arm}`] ?? "check") : grade.verdict;
    const quote = gradeQuote(q, row, picked, picked[0].fetchedAt);
    return { ...row, q, why: grade.why, verdict, quote_verified: quote.verified, quote_states: quote.states };
  });
  const inRun = [...ARMS, TEXT_ARM].filter((arm) => rows.some((r) => r.arm === arm));
  const table = summarize(rows, inRun);
  const complete = rows.length === questions.length * inRun.length;
  const n = (x) => Math.round(x).toLocaleString("en");
  const line = (t) =>
    `| ${t.group} | ${t.arm} | ${t.right} of ${t.questions} | ${t.check} | ${t.quoteVerified} of ${t.answered} | ${t.quoteStates} of ${t.answered} | ${n(t.input / (t.questions || 1))} | ${n(t.medianInput)} | ${n(t.output / (t.questions || 1))} | ${(t.calls / (t.questions || 1)).toFixed(1)} | ${money(t.usd)} |`;
  const aggregate = `| Group | Arm | Right | For a person to check | Quote verified | Quote states the answer | Input tokens per question | Median | Output tokens per question | Calls per question | Cost |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
${table.map(line).join("\n")}

${complete ? "" : `INCOMPLETE: ${rows.length} of ${questions.length * inRun.length} answers.\n\n`}Spent in total: ${money(results.spent_usd)}, of which summaries ${money(summaries.usd)}.

${claim(table, complete)}
`;
  await writeFile(file("aggregate.md"), aggregate); // numbers only: the one file that may be copied into the repo
  const shown = (r) =>
    `### ${r.id}/${r.arm} (${r.group}): ${r.verdict}, ${r.why}\n- Question: ${r.q.question}\n- Expected: ${r.q.gold ? r.q.gold.map((ways) => ways[0]).join(" and ") : "not stated on any page"}\n- Answer: ${r.found ? r.answer : "(not found)"}\n- Quote (${r.quote_verified ? "on the page" : "NOT on the page"}): ${r.quote}\n`;
  const open = rows.filter((r) => r.verdict === "check");
  await writeFile(file("cases.md"), `# For a person to check: ${open.length}\n\n${open.map(shown).join("\n")}\n# Every answer\n\n${rows.map(shown).join("\n")}`);
  console.log(aggregate);
  if (open.length) console.log(`${open.length} answers need a person. Read them in cases.md, put "<id>/<arm>": "right" or "wrong" in judged.json, then run --report.\n\n${open.map(shown).join("\n")}`);
}
