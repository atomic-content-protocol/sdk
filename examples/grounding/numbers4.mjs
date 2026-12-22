import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./run4.mjs", import.meta.url), "utf8");
const h = src.slice(src.indexOf("// ---- text helpers"), src.indexOf("const MIN_PASSAGE_WORDS"));
const { decode, normWords } = await import(`data:text/javascript,${encodeURIComponent(h + "\nexport { decode, normWords };")}`);
const sample = Object.fromEntries(JSON.parse(readFileSync(new URL("./out/sample.json", import.meta.url))).cards.map((c) => [c.card_id, c]));
const R = JSON.parse(readFileSync(new URL("./out/results4.json", import.meta.url))).results.filter((r) => !r.error);
// digits only: "11am" -> "11", "$529,000" -> "529000", "1 ¼" handled as its own case
const nums = (s) => [...decode(s).normalize("NFKC").replace(/(\d),(\d{3})/g, "$1$2").matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);
let withNum = 0, allInPassage = 0, someOnlyOnPage = 0, notOnPage = 0; const bad = [];
for (const r of R) {
  const page = decode(sample[r.card_id].page_text).normalize("NFKC").replace(/(\d),(\d{3})/g, "$1$2");
  for (const f of r.facts) {
    const n = nums(f.value); if (!n.length) continue; withNum++;
    const pas = new Set(nums(f.passage)); const pg = new Set(nums(page));
    const miss = n.filter((x) => !pas.has(x)); const nowhere = miss.filter((x) => !pg.has(x));
    if (!miss.length) allInPassage++; else if (!nowhere.length) { someOnlyOnPage++; bad.push(`elsewhere on page: ${miss} | "${f.value}"`); } else { notOnPage++; bad.push(`NOT ON PAGE: ${nowhere} | "${f.value}" | passage: ${f.passage.slice(0, 90)}`); }
  }
}
console.log({ facts_with_numbers: withNum, every_number_in_its_passage: allInPassage, a_number_only_elsewhere_on_page: someOnlyOnPage, a_number_not_on_page: notOnPage });
console.log(bad.join("\n"));
// fair spot check: 20 random facts from ALL facts (seeded)
let seed = 2026; const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const all = R.flatMap((r) => r.facts.map((f) => ({ c: r.card_id.slice(0, 8), ...f })));
console.log("\n=== 20 random facts (all, not only verified) ===");
for (let i = 0; i < 20; i++) { const f = all.splice(Math.floor(rand() * all.length), 1)[0]; console.log(`${i + 1}. ${f.c} [${f.type}] ${f.value}\n   passage (${f.passage_check}): ${f.passage.slice(0, 200)}`); }
