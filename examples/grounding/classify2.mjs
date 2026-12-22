// For every fact a backed-check missed: is it elsewhere on the page (quote coverage) or nowhere (added fact)?
import { readFileSync, writeFileSync } from "node:fs";
const src = readFileSync(new URL("./run2.mjs", import.meta.url), "utf8");
const helpers = src.slice(src.indexOf("// ---- text helpers"), src.indexOf("// ---- prompt"));
const { decode, normWords } = await import(`data:text/javascript,${encodeURIComponent(helpers + "\nexport { decode, normWords };")}`);
const sample = Object.fromEntries(JSON.parse(readFileSync(new URL("./out/sample.json", import.meta.url))).cards.map((c) => [c.card_id, c]));
const r2 = JSON.parse(readFileSync(new URL("./out/results2.json", import.meta.url))).results.filter((r) => !r.error);
let onPage = 0, offPage = 0, partOfWord = 0; const off = [];
let sentencesAllFactsOnPage = 0, sentences = 0, shortQuoteOnly = 0;
for (const r of r2) {
  const page = ` ${normWords(decode(sample[r.card_id].page_text)).join(" ")} `;
  for (const s of r.sentences) {
    sentences++;
    let allOn = true;
    for (const f of s.facts) {
      if (page.includes(` ${f} `)) { if (s.facts_missing.includes(f)) onPage++; continue; }
      if (page.includes(f)) { partOfWord++; continue; }      // e.g. "45" inside "f45", "asian" vs "asia"
      offPage++; allOn = false; off.push(`${r.card_id.slice(0,8)} "${f}" in: ${s.sentence.slice(0, 120)}`);
    }
    if (allOn) sentencesAllFactsOnPage++;
    if (!s.quotes.some((q) => q.accepted) && s.quotes.every((q) => q.why === "under 5 words")) shortQuoteOnly++;
  }
}
console.log({ facts_missing_from_quotes_but_on_page: onPage, facts_only_inside_another_word: partOfWord, facts_not_on_page_at_all: offPage, sentences, sentences_with_every_fact_on_page: sentencesAllFactsOnPage, sentences_rejected_only_for_short_quotes: shortQuoteOnly });
console.log(off.join("\n"));
writeFileSync(new URL("./out/classify2.json", import.meta.url), JSON.stringify({ onPage, partOfWord, offPage, sentences, sentencesAllFactsOnPage, shortQuoteOnly, off }, null, 2));
