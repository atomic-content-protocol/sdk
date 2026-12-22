import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./run3.mjs", import.meta.url), "utf8");
const h = src.slice(src.indexOf("// ---- text helpers"), src.indexOf("// ---- prompts"));
const { decode, normWords } = await import(`data:text/javascript,${encodeURIComponent(h + "\nexport { decode, normWords };")}`);
const sample = Object.fromEntries(JSON.parse(readFileSync(new URL("./out/sample.json", import.meta.url))).cards.map((c) => [c.card_id, c]));
const R = JSON.parse(readFileSync(new URL("./out/results3.json", import.meta.url))).results.filter((r) => !r.error);
const STOP = new Set("the a an this that it its they their he she his her we our you your is are was were with and or for of in on at to from by as during first".split(" "));
const facts = (s) => {
  const out = new Set();
  for (const m of decode(s).matchAll(/\d[\d,.%$]*/g)) out.add(normWords(m[0]).join(" "));
  decode(s).split(/\s+/).forEach((t, i) => { const w = t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""); if (i && /^\p{Lu}/u.test(w) && !STOP.has(w.toLowerCase())) out.add(normWords(w).join(" ")); });
  return [...out].filter(Boolean);
};
const has = (hay, f) => ` ${normWords(hay).join(" ")} `.includes(` ${f} `);
let n = 0, cited = 0, other = 0, page = 0, none = 0; const bad = [];
for (const r of R) {
  const title = decode(sample[r.card_id].page_title ?? "");
  const picked = r.picked.filter((p) => p.accepted).map((p) => p.passage).join(" | ") + " | " + title;
  const pageText = decode(sample[r.card_id].page_text) + " " + title;
  for (const s of r.sentences) for (const f of facts(s.sentence)) {
    n++;
    if (has(s.cited_text.join(" | "), f)) cited++;
    else if (has(picked, f)) { other++; }
    else if (has(pageText, f)) { page++; bad.push(`on page, not in passages: "${f}" — ${s.sentence.slice(0, 110)}`); }
    else { none++; bad.push(`NOT ON PAGE: "${f}" — ${s.sentence.slice(0, 110)}`); }
  }
}
console.log({ names_and_numbers: n, in_cited_passages: cited, in_another_picked_passage: other, on_page_but_not_picked: page, not_on_page: none });
console.log(bad.join("\n"));
