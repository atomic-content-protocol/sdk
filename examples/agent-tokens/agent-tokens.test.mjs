// node --test examples/agent-tokens/agent-tokens.test.mjs   (build the packages first; no network, no key)
// Every page, fact and question here is invented.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  askQuestion,
  Budget,
  CapReached,
  claim,
  cleanQuote,
  goldPiece,
  gradeAnswer,
  gradeQuote,
  pickPages,
  pieces,
  priceUsd,
  summarize,
  toMarkdown,
  visibleText,
} from "./lib.mjs";

const { receiptFor } = await import(fileURLToPath(new URL("../../packages/core/dist/index.js", import.meta.url)));

const READ_AT = "2027-01-01T08:00:00.000Z";
const BOILER = "<p>Call the front desk for anything you need while you stay with us at the lodge by the lake.</p>".repeat(6);
const html = (title, body) => `<!doctype html><html><head><title>${title}</title><meta name="description" content="About ${title}"><style>p{color:red}</style></head>
<body><nav><a href="/all">All pages</a></nav><!-- <script>--><script>var hidden = "secret words";</script><main><h1>${title}</h1>${body}${BOILER}</main><footer>Harbor Lodge, 1 Pier Road</footer></body></html>`;
const PAGES = [
  ["https://lodge.example/boathouse", html("Boathouse", "<p>The Boathouse sleeps <b>six</b> guests &amp; has a stove.</p><p>It was built in <a href='/h'>1931</a> by a ferry captain.</p>")],
  ["https://lodge.example/policies", html("Policies", "<p>Dogs are welcome for a fee of $40 per night.</p>")],
  ["https://lodge.example/dining", html("Dining", "<p>Breakfast is served from 7:30 every morning.</p>")],
  ["https://lodge.example/trails", html("Trails", "<p>There are sixteen miles of trails around the lake.</p>")],
];
const { extractPageFromHtml } = await import(fileURLToPath(new URL("../../packages/core/dist/index.js", import.meta.url)));
const page = ([url, source], facts = []) => {
  const { text, title } = extractPageFromHtml(source, url);
  return { url, title, text, html: source, markdown: toMarkdown(source, url), visible: visibleText(source), facts };
};
const BOATHOUSE = page(PAGES[0]);

test("prices change for the whole request above 100,000 prompt tokens", () => {
  assert.equal(priceUsd(100_000, 1_000), (100_000 * 0.1 + 1_000 * 0.5) / 1e6);
  assert.equal(priceUsd(100_001, 1_000), (100_001 * 0.5 + 1_000 * 2.5) / 1e6);
});

test("the cap stops a call that could pass it, before the call", () => {
  const budget = new Budget(1, 0.95);
  assert.throws(() => budget.check(0.06), CapReached);
  budget.check(0.04);
});

test("page picking finds the page by its words and by its address", () => {
  const pages = PAGES.map((p) => page(p));
  assert.equal(pickPages("What is the fee for dogs?", pages)[0], "https://lodge.example/policies");
  assert.equal(pickPages("How many people sleep in the boathouse?", pages)[0], "https://lodge.example/boathouse");
  assert.equal(pickPages("fee for dogs", pages).length, 3);
});

test("markdown follows Cloudflare's layout: frontmatter, body without menus and footer, JSON-LD last", () => {
  const source = PAGES[0][1].replace("</head>", '<script type="application/ld+json">{"@type":"Hotel"}</script></head>');
  const md = toMarkdown(source.replace("<h1>", '<img alt="x" src="data:image/png;base64,AAAA"><h1>'), PAGES[0][0]);
  assert.match(md, /^---\ntitle: Boathouse\ndescription: About Boathouse\n---\n/);
  assert.match(md, /# Boathouse[\s\S]*\*\*six\*\* guests & has a stove/);
  assert.match(md, /```json\n\{"@type":"Hotel"\}\n```$/);
  for (const gone of ["All pages", "Pier Road", "secret words", "color:red", "base64"]) assert.ok(!md.includes(gone), gone);
});

test("visible text keeps menus and footer and survives a comment that wraps a script", () => {
  assert.match(BOATHOUSE.visible, /All pages Boathouse The Boathouse sleeps six guests & has a stove\..*1 Pier Road$/);
  assert.ok(!BOATHOUSE.visible.includes("secret"));
});

test("the arms differ only in how the same pages are shown", () => {
  const picked = PAGES.slice(0, 3).map((p) => page(p, [{ value: "six guests", receipt: { quote: "The Boathouse sleeps six guests" } }]));
  assert.equal(pieces("html", picked).length, 3);
  assert.equal(pieces("markdown", picked).length, 3);
  const facts = pieces("facts", picked);
  assert.equal(facts.length, 4);
  assert.match(facts[0], /PAGE 1: [\s\S]*six guests \| "The Boathouse sleeps six guests"[\s\S]*PAGE 3: /);
  assert.deepEqual(facts.slice(1), pieces("markdown", picked));
});

const reply = (value, input = 1_000) => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  text: JSON.stringify(value),
  usage: { input_tokens: input, output_tokens: 50 },
  usd: 0.001,
});
const NO = { found: false, answer: "", quote: "", page: 0 };

test("every step is counted, and each call carries what was read before", async () => {
  const seen = [];
  const replies = [reply(NO, 1_000), reply({ found: true, answer: "six", quote: "sleeps six guests", page: 2 }, 2_000)];
  const row = await askQuestion("How many?", ["one", "two", "three"], async (messages) => {
    seen.push(messages.map((m) => m.role).join());
    return replies.shift();
  });
  assert.deepEqual(seen, ["user", "user,assistant,user"]);
  assert.equal(row.answer, "six");
  assert.deepEqual(row.calls.map((c) => c.input_tokens), [1_000, 2_000]);
});

test("an unreadable answer is counted and graded wrong, never asked again", async () => {
  let n = 0;
  const row = await askQuestion("How many?", ["one", "two"], async () => {
    n++;
    return { ...reply(NO), text: '{"found": tr', stop_reason: "max_tokens" };
  });
  assert.equal(n, 1);
  assert.equal(row.calls.length, 1);
  assert.equal(gradeAnswer({ group: "none" }, row).verdict, "wrong");
});

const Q = { id: "s1", group: "sheet", gold: [["six", "6"], ["guests"]] };
test("code decides only what it can", () => {
  const grade = (q, row) => gradeAnswer(q, { found: true, ...row }).verdict;
  assert.equal(grade(Q, { answer: "6 guests" }), "right");
  assert.equal(grade(Q, { answer: "16 guests" }), "check");
  assert.equal(grade(Q, { answer: `6 guests ${"and more ".repeat(20)}` }), "check");
  assert.equal(grade(Q, { found: false, answer: "" }), "wrong");
  assert.equal(grade({ group: "none" }, { found: false, answer: "" }), "right");
  assert.equal(grade({ group: "none" }, { answer: "$20" }), "check");
});

test("a quote counts only when it is on the page the model named, whatever markup it copied", () => {
  const picked = [BOATHOUSE, page(PAGES[1])];
  const quote = (text, n = 1) => gradeQuote(Q, { found: true, quote: text, page: n }, picked, READ_AT);
  const good = { verified: true, states: true };
  assert.deepEqual(quote("The Boathouse sleeps six guests"), good);
  assert.deepEqual(quote("The Boathouse sleeps <b>six</b> guests &amp; has"), good);
  assert.deepEqual(quote("The Boathouse sleeps **six** guests"), good);
  assert.deepEqual(quote("was built in [1931](/h) by a ferry captain"), { verified: true, states: false });
  assert.equal(quote("The Boathouse sleeps six guests", 2).verified, false);
  assert.equal(quote("The Boathouse has a heated indoor pool").verified, false);
  assert.equal(quote("The Boathouse sleeps six guests", 9).verified, false);
  assert.equal(cleanQuote("[(1) 23](tel:1)[a@b.example](mailto:a@b.example)"), "(1) 23 a@b.example");
});

test("the expected stop follows the page the answer is on", () => {
  const q = { group: "page", pages: ["b"] };
  assert.equal(goldPiece("markdown", q, ["a", "b"]), 1);
  assert.equal(goldPiece("facts", q, ["a", "b"]), 2);
  assert.equal(goldPiece("facts", { ...q, group: "sheet" }, ["a", "b"]), 0);
  assert.equal(goldPiece("facts", q, ["a"]), Number.POSITIVE_INFINITY);
});

const rowsFor = (factsRight, factsInput, verdict = "right") =>
  ["sheet", "page", "none"].flatMap((group) =>
    ["html", "markdown", "facts"].flatMap((arm) =>
      Array.from({ length: 10 }, (_, i) => ({
        group,
        arm,
        found: true,
        verdict: arm === "facts" ? (i < factsRight ? verdict : "wrong") : "right",
        calls: [{ input_tokens: arm === "facts" ? factsInput : 1_000, output_tokens: 0, usd: 0 }],
      }))
    )
  );
test("the claim rule can say no", () => {
  assert.match(claim(summarize(rowsFor(9, 500)), true), /^Claim allowed/);
  assert.match(claim(summarize(rowsFor(8, 500)), true), /^No claim: facts-first is behind/);
  assert.match(claim(summarize(rowsFor(10, 900)), true), /^No claim: facts-first did not save/);
  assert.match(claim(summarize(rowsFor(10, 500, "check")), true), /^No claim yet/);
  assert.match(claim(summarize(rowsFor(10, 500)), false), /^No claim: the run is not complete/);
});

// ---- the whole program against a fake model ------------------------------------------------------

const dir = await mkdtemp(path.join(tmpdir(), "agent-tokens-"));
after(() => rm(dir, { recursive: true, force: true }));
const fact = (value, quote, i) => ({
  type: "other",
  value,
  receipt: receiptFor(quote, { text: page(PAGES[i]).text, url: PAGES[i][0], readAt: READ_AT }),
});
async function setup() {
  await mkdir(path.join(dir, "html"), { recursive: true });
  await Promise.all(PAGES.map(([, source], i) => writeFile(path.join(dir, "html", `${i}.html`), source)));
  const save = (name, value) => writeFile(path.join(dir, name), JSON.stringify(value));
  await save("html-index.json", PAGES.map(([url], i) => ({ url, file: `${i}.html`, fetched_at: READ_AT })));
  await save("pages.json", { pages: PAGES.map((p) => ({ url: p[0], text: page(p).text })) });
  const facts = [[fact("six guests", "The Boathouse sleeps six guests", 0)], [], [fact("7:30", "Breakfast is served from 7:30 every morning", 2)], []];
  await save("sheet.json", { results: PAGES.map(([url], i) => ({ url, facts: facts[i], usage: { input_tokens: 100, output_tokens: 10 } })) });
  await save("questions.json", {
    questions: [
      { id: "s1", group: "sheet", question: "How many guests does the Boathouse sleep?", gold: [["six", "6"]], evidence: "The Boathouse sleeps six guests", pages: [PAGES[0][0]] },
      { id: "p1", group: "page", question: "What is the fee for dogs?", gold: [["$40"]], evidence: "Dogs are welcome for a fee of $40 per night", pages: [PAGES[1][0]] },
      { id: "n1", group: "none", question: "Does the lodge lend kayaks?" },
    ],
  });
}
/** Answers from the text it was sent, like a perfect reader; `calls` counts requests. */
function fakeModel() {
  const state = { calls: 0 };
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    state.calls++;
    const sent = JSON.stringify(body.messages);
    const properties = Object.keys(body.output_config.format.schema.properties);
    const has = (words) => sent.replace(/<\/?b>|\*\*/g, "").includes(words);
    let answer = NO;
    if (properties.includes("passages")) answer = { passages: ["Call the front desk for anything you need"] };
    else if (properties.includes("sentences")) answer = { sentences: [{ sentence: "A lodge by a lake.", passages: [1] }] };
    else if (has("How many guests") && has("sleeps six guests")) answer = { found: true, answer: "six", quote: "The Boathouse sleeps six guests", page: 1 };
    else if (has("fee for dogs") && has("fee of $40")) answer = { found: true, answer: "$40 per night", quote: "a fee of $40 per night", page: 1 };
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        id: "msg",
        type: "message",
        role: "assistant",
        model: body.model,
        content: [{ type: "text", text: JSON.stringify(answer) }],
        stop_reason: "end_turn",
        usage: { input_tokens: 1_000, output_tokens: 100 },
      })
    );
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })));
}
function program(url, ...flags) {
  const script = fileURLToPath(new URL("./run.mjs", import.meta.url));
  const files = ["--data", dir, "--pages", path.join(dir, "pages.json"), "--facts", path.join(dir, "sheet.json")];
  const env = { PATH: process.env.PATH, ...(url ? { ANTHROPIC_API_KEY: "test", ANTHROPIC_BASE_URL: url } : {}) };
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...files, ...flags], { env });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
  });
}

test("dry run without a key, a run that stops at the cap, resume, report", async () => {
  await setup();
  const { server, state, url } = await fakeModel();
  try {
    const dry = await program(null, "--dry-run");
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /sheet +1 questions, answer page among the 3 picked for 1/);
    assert.match(dry.out, /No calls were made/);

    // Eight summary calls at $0.00015 pass; the answers' reserve does not fit any more.
    const stopped = await program(url, "--run", "--cap", "0.0035");
    assert.equal(stopped.code, 1);
    assert.match(stopped.out, /Stopped before a call that could pass the cap/);
    const before = JSON.parse(await readFile(path.join(dir, "results.json"), "utf8"));
    assert.ok(before.spent_usd > 0 && before.spent_usd <= 0.0035);
    assert.ok(Math.abs(before.spent_usd - state.calls * 0.00015) < 1e-9, "every call is in the spend");

    const done = await program(url, "--run", "--cap", "1");
    assert.equal(done.code, 0, done.out);
    const results = JSON.parse(await readFile(path.join(dir, "results.json"), "utf8"));
    assert.equal(results.rows.length, 9);
    assert.ok(Math.abs(results.spent_usd - state.calls * 0.00015) < 1e-9, "spend carries over a resume");
    const callsOf = (id, arm) => results.rows.find((r) => r.id === id && r.arm === arm).calls.length;
    assert.deepEqual(["html", "markdown", "facts"].map((arm) => callsOf("s1", arm)), [1, 1, 1]);
    assert.deepEqual(["html", "markdown", "facts"].map((arm) => callsOf("p1", arm)), [1, 1, 2]);
    assert.deepEqual(["html", "markdown", "facts"].map((arm) => callsOf("n1", arm)), [3, 3, 4]);
    assert.match(done.out, /\| sheet \| facts \| 1 of 1 \| 0 \| 1 of 1 \| 1 of 1 \|/);

    const calls = state.calls;
    await program(url, "--run", "--cap", "1");
    assert.equal(state.calls, calls, "a finished run asks nothing again");

    // Other questions must not be mixed with saved answers.
    const q = JSON.parse(await readFile(path.join(dir, "questions.json"), "utf8"));
    q.questions[2].question = "Does the lodge lend canoes?";
    await writeFile(path.join(dir, "questions.json"), JSON.stringify(q));
    const mixed = await program(url, "--run", "--cap", "1");
    assert.match(mixed.out, /made from other questions/);
    assert.equal(state.calls, calls);

    // A question whose gold value is not in its passage never reaches the model.
    q.questions[0].gold = [["nine"]];
    await writeFile(path.join(dir, "questions.json"), JSON.stringify(q));
    assert.match((await program(null, "--dry-run")).out, /s1: the evidence passage does not state the gold value/);
  } finally {
    server.close();
  }
});
