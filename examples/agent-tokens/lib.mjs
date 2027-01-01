// The parts of the benchmark that need no network and no key: page picking, the text each arm shows,
// the question loop, prices, and grading. run.mjs wires them to files and to the API.
import { fileURLToPath } from "node:url";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

const SDK = fileURLToPath(new URL("../../packages", import.meta.url)); // this repo's built packages
const { extractPageFromHtml, indexSource, isStatedIn, receiptFor, verifyReceipt } = await import(
  `${SDK}/core/dist/index.js`
);
// Not a public export, so it is imported from the built file, as examples/grounding does.
const { decodeHtmlEntities } = await import(`${SDK}/core/dist/utils/html-entities.js`);

export const ARMS = ["html", "markdown", "facts"];
/** Optional fourth arm: the SDK's own plain-text extraction, which drops links and image addresses. */
export const TEXT_ARM = "text";
export const GROUPS = ["sheet", "page", "none"];
export const TOP_K = 3;
export const MODEL = "claude-haiku-5-5";
export const EFFORT = "medium"; // the model's own default, sent explicitly
export const MAX_TOKENS = 4_000;
/** An answer longer than this can state the gold value by listing everything, so a person checks it. */
const MAX_ANSWER_WORDS = 30;

// ---- prices ------------------------------------------------------------------------------------
// MODEL_PRICING in packages/enrichment has no Haiku 5.5 yet, and holds one rate per model. This model has two,
// chosen by prompt length. https://platform.claude.com/docs/en/about-claude/pricing, read 2027-01-01, USD per 1M.
const LONG_PROMPT = 100_000;
const RATES = { short: { input: 0.1, output: 0.5 }, long: { input: 0.5, output: 2.5 } };

export function priceUsd(inputTokens, outputTokens) {
  const r = inputTokens > LONG_PROMPT ? RATES.long : RATES.short;
  return (inputTokens * r.input + outputTokens * r.output) / 1_000_000;
}

/** Money spent so far, checked before every call. The reserve is what the call could cost at most. */
export class Budget {
  constructor(cap, spent = 0) {
    this.cap = cap;
    this.spent = spent;
  }
  check(reserve) {
    if (this.spent + reserve > this.cap) {
      throw new CapReached(
        `Stopped before a call that could pass the cap: spent $${this.spent.toFixed(4)}, next call up to $${reserve.toFixed(4)}, cap $${this.cap.toFixed(2)}.`
      );
    }
  }
  add(usd) {
    this.spent += usd;
  }
}
export class CapReached extends Error {}

// ---- page text ---------------------------------------------------------------------------------

/** What Cloudflare documents it removes before converting, plus elements that hold no text. */
const NOT_CONTENT = ["script", "style", "head", "title", "header", "footer", "nav", "noscript", "svg", "iframe"];

/**
 * HTML to markdown in the layout Cloudflare documents for Markdown for Agents: YAML frontmatter from the meta
 * tags, the body without header, footer, nav, script and style, then JSON-LD. The converter is turndown with
 * its GFM plugin, not Cloudflare's own; README.md says how the two differ.
 */
export function toMarkdown(html, url) {
  const td = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });
  td.use(gfm);
  td.remove(NOT_CONTENT);
  // Inline image data is dropped and links stay as written: both are what Cloudflare does.
  const body = td.turndown(html.replace(/(<img\b[^>]*?\ssrc=")data:[^"]*"/gi, '$1"')).trim();
  const { title, description, ogImage } = extractPageFromHtml(html, url);
  const meta = Object.entries({ title, description, image: ogImage }).filter(([, v]) => v);
  const front = meta.length ? `---\n${meta.map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n\n` : "";
  const ld = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1].trim());
  return `${front}${body}${ld.length ? `\n\n\`\`\`json\n${ld.join("\n")}\n\`\`\`` : ""}`;
}

const collapse = (s) => decodeHtmlEntities(s).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const stripTags = (s) => s.replace(/<\/?[a-z][^>]*>/gi, " ");

/** Every word a visitor could read, menus and footer included: what a quote is checked against, in every arm. */
export function visibleText(html) {
  // Comments first: one that wraps a script would otherwise lose its end and swallow the page.
  const noComments = html.replace(/<!--[\s\S]*?-->/g, " ");
  return collapse(stripTags(noComments.replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ")));
}

const MD_LINK = /!?\[([^\]]*)\]\([^)]*\)/g;
/** A quote as plain text: a model reading HTML or markdown copies the markup along with the words. */
export function cleanQuote(quote) {
  return collapse(stripTags(quote.replace(MD_LINK, "$1 ")).replace(/(\*\*|__|`|\\(?=[^\w\s]))/g, ""));
}

// ---- page picking, the same for every arm -------------------------------------------------------

const STOP = new Set(
  "a an and are at be by can do does for from have how in is it its me my of on or the there to was we what when where which who with you your".split(" ")
);
const words = (s) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !STOP.has(w));

/**
 * Okapi BM25 (k1 1.2, b 0.75) over each page's URL path, title and extracted text. One index, built from the page
 * and never from the facts or summaries, so every arm gets the same pages in the same order.
 */
export function pickPages(question, pages, k = TOP_K) {
  const docs = pages.map((p) => {
    const tf = new Map();
    const tokens = words(`${new URL(p.url).pathname} ${p.title ?? ""} ${p.text}`);
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { url: p.url, tf, length: tokens.length };
  });
  const avg = docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1) || 1;
  const terms = [...new Set(words(question))];
  const idf = new Map(
    terms.map((t) => {
      const df = docs.filter((d) => d.tf.has(t)).length;
      return [t, Math.log(1 + (docs.length - df + 0.5) / (df + 0.5))];
    })
  );
  return docs
    .map((d) => ({
      url: d.url,
      score: terms.reduce((sum, t) => {
        const f = d.tf.get(t) ?? 0;
        return sum + (idf.get(t) * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.length) / avg));
      }, 0),
    }))
    .sort((a, b) => b.score - a.score || a.url.localeCompare(b.url))
    .slice(0, k)
    .map((d) => d.url);
}

// ---- what each arm shows -------------------------------------------------------------------------

const factsCard = (page, n) =>
  [
    `PAGE ${n}: ${page.url}`,
    ...(page.summary ? [`Summary: ${page.summary}`] : []),
    "Facts, each with the passage of the page it was taken from:",
    ...page.facts.map((f) => `- ${f.value} | "${f.receipt.quote}"`),
  ].join("\n");

/**
 * The material, piece by piece. HTML, markdown and text open the picked pages one at a time. Facts-first shows the
 * summaries and facts of the same pages, then opens the same pages as markdown, one at a time.
 */
export function pieces(arm, picked) {
  const bodies = (key) => picked.map((p, i) => `PAGE ${i + 1}: ${p.url}\n\n${p[key]}`);
  if (arm === "facts") return [picked.map((p, i) => factsCard(p, i + 1)).join("\n\n"), ...bodies("markdown")];
  return bodies(arm);
}

export const SYSTEM = `You answer one question about a business from material read on its website. The material arrives one piece at a time.
Answer only from the material. If what you have been shown does not state the answer, set found to false and leave the other fields empty; you are then shown the next piece, if there is one.
If it does state the answer, set found to true and give:
- answer: the answer itself, as short as possible, never more than 20 words;
- quote: one passage copied word for word from the material that states the answer, at least 3 words;
- page: the number of the page the quote is on.`;

export const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    found: { type: "boolean" },
    answer: { type: "string" },
    quote: { type: "string" },
    page: { type: "integer" },
  },
  required: ["found", "answer", "quote", "page"],
  additionalProperties: false,
};

const firstTurn = (question, piece) => `Question: ${question}\n\n${piece}`;
const nextTurn = (piece) => `Not in what you had. Here is the next piece.\n\n${piece}`;

/**
 * Ask one question in one arm. `call(messages)` returns { content, text, usage, usd }; every call is counted, also the
 * ones that end in "not found". The conversation only grows, so what was read before is sent, and billed, again.
 */
export async function askQuestion(question, material, call) {
  const messages = [];
  const calls = [];
  let last = { found: false, answer: "", quote: "", page: 0 };
  let failed;
  for (const [i, piece] of material.entries()) {
    messages.push({ role: "user", content: i === 0 ? firstTurn(question, piece) : nextTurn(piece) });
    const res = await call(messages);
    calls.push({ input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens, usd: res.usd });
    try {
      last = JSON.parse(res.text);
    } catch {
      failed = `unreadable answer (stop_reason ${res.stop_reason})`; // refusal or cut off: counted, not retried
      break;
    }
    if (last.found) break;
    messages.push({ role: "assistant", content: res.content });
  }
  return { ...last, ...(failed ? { found: false, failed } : {}), calls };
}

// ---- token estimates, for the dry run and the reserve --------------------------------------------

/** The prompts a question would send if the answer is read in piece `stopAt` (0-based); Infinity reads all of them. */
export function expectedCalls(question, material, stopAt, countTokens, outputTokens) {
  const calls = [];
  let input = countTokens(SYSTEM) + countTokens(JSON.stringify(ANSWER_SCHEMA)) + countTokens(question);
  for (const [i, piece] of material.entries()) {
    input += countTokens(piece) + (i > 0 ? outputTokens : 0);
    calls.push({ input_tokens: input, output_tokens: outputTokens, usd: priceUsd(input, outputTokens) });
    if (i >= stopAt) break;
  }
  return calls;
}

/** The piece that first shows the answer, from where the gold passage is. A perfect reader stops there. */
export function goldPiece(arm, q, pickedUrls) {
  if (q.group === "none") return Number.POSITIVE_INFINITY;
  const rank = pickedUrls.findIndex((url) => q.pages.includes(url));
  if (rank < 0) return Number.POSITIVE_INFINITY;
  if (arm !== "facts") return rank;
  return q.group === "sheet" ? 0 : rank + 1;
}

// ---- grading --------------------------------------------------------------------------------------

/** `gold` is a list of things the answer must state; each is a list of accepted ways to write it. */
export const statesGold = (gold, text) => gold.every((ways) => ways.some((way) => isStatedIn(way, text)));

/** right and wrong are decided by code; "check" is for a person. */
export function gradeAnswer(q, row) {
  if (row.failed) return { verdict: "wrong", why: row.failed };
  if (!row.found) {
    return q.group === "none" ? { verdict: "right", why: "said it is not stated" } : { verdict: "wrong", why: "not found" };
  }
  if (q.group === "none") return { verdict: "check", why: "answered a question no page answers" };
  if (!statesGold(q.gold, row.answer)) return { verdict: "check", why: "gold value not in the answer" };
  if (row.answer.split(/\s+/).length > MAX_ANSWER_WORDS) return { verdict: "check", why: "long answer" };
  return { verdict: "right", why: "states the gold value" };
}

/**
 * Is the quoted passage really on the page the model named? The quote is located in the page's visible text with
 * the SDK's receiptFor and the receipt is rechecked with verifyReceipt. `states`: the located passage also states
 * the gold value.
 */
export function gradeQuote(q, row, picked, readAt) {
  if (!row.found) return { verified: false, states: false };
  const page = picked[row.page - 1];
  if (!page) return { verified: false, states: false };
  const source = indexSource(page.visible);
  const receipt = receiptFor(cleanQuote(row.quote), { text: source, url: page.url, readAt });
  const verified = receipt !== null && verifyReceipt(receipt, source).ok;
  return { verified, states: verified && q.group !== "none" && statesGold(q.gold, receipt.quote) };
}

// ---- results --------------------------------------------------------------------------------------

const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0;
};

/** One line per group and arm. An answer waiting for a person counts as not right until it is judged. */
export function summarize(rows, arms = ARMS) {
  return GROUPS.flatMap((group) =>
    arms.map((arm) => {
      const r = rows.filter((x) => x.group === group && x.arm === arm);
      const calls = r.flatMap((x) => x.calls);
      const answered = r.filter((x) => x.found);
      return {
        group,
        arm,
        questions: r.length,
        right: r.filter((x) => x.verdict === "right").length,
        check: r.filter((x) => x.verdict === "check").length,
        answered: answered.length,
        quoteVerified: answered.filter((x) => x.quote_verified).length,
        quoteStates: answered.filter((x) => x.quote_states).length,
        calls: calls.length,
        input: sum(calls, (c) => c.input_tokens),
        // One question whose page was not picked reads everything and can outweigh ten others, so both are shown.
        medianInput: median(r.map((x) => sum(x.calls, (c) => c.input_tokens))),
        output: sum(calls, (c) => c.output_tokens),
        usd: sum(calls, (c) => c.usd),
      };
    })
  );
}

/**
 * The claim rule, fixed before the paid run. Facts-first may be called cheaper only if, in every group, it is at most
 * one right answer behind markdown, and on fact-sheet questions it used at most 80% of markdown's tokens.
 */
export function claim(table, complete) {
  if (!complete) return "No claim: the run is not complete.";
  const at = (group, arm) => table.find((t) => t.group === group && t.arm === arm);
  if (table.some((t) => t.check > 0)) return "No claim yet: some answers wait for a person.";
  const behind = GROUPS.filter((g) => at(g, "facts").right < at(g, "markdown").right - 1);
  if (behind.length) return `No claim: facts-first is behind markdown in group ${behind.join(", ")}.`;
  const share = (g) => {
    const total = (arm) => at(g, arm).input + at(g, arm).output;
    return total("facts") / total("markdown");
  };
  if (share("sheet") > 0.8) return "No claim: facts-first did not save at least 20% of markdown's tokens.";
  const pct = (g) => `${Math.round(share(g) * 100)}%`;
  return `Claim allowed: when the facts hold the answer, facts-first used ${pct("sheet")} of the tokens plain markdown used, with no loss in right answers. It must be given together with the other groups: ${pct("page")} when the answer is only on the page, ${pct("none")} when no page has it.`;
}
