// Round 4: split unverified facts into "label words only" vs "a number or name not in the passage",
// and for the latter, whether that number/name is anywhere on the page.
import { readFileSync, writeFileSync } from "node:fs";
const src = readFileSync(new URL("./run4.mjs", import.meta.url), "utf8");
const h = src.slice(src.indexOf("// ---- text helpers"), src.indexOf("const MIN_PASSAGE_WORDS"));
const { decode, normWords } = await import(`data:text/javascript,${encodeURIComponent(h + "\nexport { decode, normWords };")}`);
const sample = Object.fromEntries(JSON.parse(readFileSync(new URL("./out/sample.json", import.meta.url))).cards.map((c) => [c.card_id, c]));
const R = JSON.parse(readFileSync(new URL("./out/results4.json", import.meta.url))).results.filter((r) => !r.error);
const key = (v) => {
  const out = new Set();
  for (const m of decode(v).matchAll(/\d[\d,.:]*/g)) normWords(m[0]).forEach((w) => out.add(w));
  decode(v).split(/\s+/).forEach((t) => { const w = t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""); if (/^\p{Lu}/u.test(w)) normWords(w).forEach((x) => out.add(x)); });
  return [...out];
};
const LABEL = new Set("phone email address class classes time minutes rating reviews price prices range".split(" "));
let total = 0, verified = 0, passageOff = 0, keyOk = 0; const keyMissOnPage = [], keyMissNowhere = [];
for (const r of R) {
  const card = sample[r.card_id]; const title = new Set(normWords(card.page_title ?? "")); const page = new Set(normWords(decode(card.page_text)));
  for (const f of r.facts) {
    total++;
    if (f.verified) { verified++; continue; }
    if (!(f.passage_check === "exact" || f.passage_check === "snapped")) { passageOff++; continue; }
    const pw = new Set(normWords(f.passage));
    const miss = key(f.value).filter((w) => !pw.has(w) && !title.has(w) && !LABEL.has(w));
    if (!miss.length) { keyOk++; continue; }
    const nowhere = miss.filter((w) => !page.has(w));
    (nowhere.length ? keyMissNowhere : keyMissOnPage).push(`${r.card_id.slice(0, 8)} [${f.type}] "${f.value}" | not in passage: ${miss.join(",")}${nowhere.length ? ` | NOT ON PAGE: ${nowhere.join(",")}` : ""}\n     passage: ${f.passage.slice(0, 160)}`);
  }
}
const out = { total, verified_strict: verified, label_words_only: keyOk, passage_not_on_page_or_short: passageOff, key_term_elsewhere_on_page: keyMissOnPage.length, key_term_not_on_page: keyMissNowhere.length };
console.log(out);
console.log("\n--- key term not on page at all ---\n" + keyMissNowhere.join("\n"));
console.log("\n--- key term on page but not in the cited passage ---\n" + keyMissOnPage.join("\n"));
writeFileSync(new URL("./out/classify4.json", import.meta.url), JSON.stringify({ ...out, keyMissNowhere, keyMissOnPage }, null, 2));
