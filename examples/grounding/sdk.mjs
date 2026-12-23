// Rounds 3 and 4 as the SDK ships them (0.7.0, needs ANTHROPIC_API_KEY): the same sample, run through
// GroundedSummaryPipeline and FactsPipeline instead of this folder's own snap() code. Every receipt is
// rechecked with verifyReceipt, with no model. Writes out/sdk.json; prints the counts.
//   npx turbo build --filter='@atomic-content-protocol/*' && node examples/grounding/collect.mjs
//   node --env-file=<path to a .env that has it> examples/grounding/sdk.mjs
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SDK = fileURLToPath(new URL("../../packages", import.meta.url)); // this repo's built packages
const { verifyReceipt } = await import(`${SDK}/core/dist/index.js`);
// The sample's page text was fetched with core 0.3.2, which kept HTML entities; decode it once, as fetch
// does since 0.4.0. Not a public export, so it is imported from the built file.
const { decodeHtmlEntities } = await import(`${SDK}/core/dist/utils/html-entities.js`);
const { BatchEnricher, FactsPipeline, GroundedSummaryPipeline, ProviderRouter } = await import(
  `${SDK}/enrichment/dist/index.js`
);
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Run with: node --env-file=<path to a .env that has it> sdk.mjs");
  process.exit(1);
}

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "out"); // git-ignored
const sample = JSON.parse(await readFile(path.join(OUT, "sample.json"), "utf8"));
const router = ProviderRouter.fromConfig({ quality: "fast", anthropic: { apiKey: process.env.ANTHROPIC_API_KEY } });
const enricher = new BatchEnricher(router, [new GroundedSummaryPipeline(), new FactsPipeline()]);

// Shells (map short links, login walls) were set aside in every round.
const cards = sample.cards.filter((c) => !c.source_url.includes("maps.app.goo.gl") && !c.source_url.includes("instagram.com"));
const acos = cards.map((card) => ({
  frontmatter: {
    id: card.card_id,
    source_type: "link",
    source_url: card.source_url,
    created: new Date().toISOString(),
    title: decodeHtmlEntities(card.page_title ?? card.card_title ?? ""),
    fetch_status: { ok: true, fetchedWith: "fetch" },
  },
  body: decodeHtmlEntities(card.page_text ?? ""),
}));

const { results, errors } = await enricher.enrichMany(acos, {
  concurrency: 4,
  onProgress: (done, total) => process.stderr.write(`\r${done}/${total} cards`),
});
process.stderr.write("\n");

const rows = results.map((aco) => {
  const sentences = aco.frontmatter.receipts?.summary ?? [];
  const facts = aco.frontmatter.facts ?? [];
  const receipts = [...sentences.flatMap((s) => s.receipts), ...facts.map((f) => f.receipt)];
  return {
    card_id: aco.frontmatter.id,
    summary: aco.frontmatter.summary ?? null,
    sentences: sentences.length,
    facts: facts.length,
    receipts: receipts.length,
    verified: receipts.filter((r) => verifyReceipt(r, aco.body).ok).length,
  };
});
const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
const totals = {
  cards: rows.length,
  errors: errors.length,
  grounded_summaries: rows.filter((r) => r.sentences > 0).length,
  sentences: sum("sentences"),
  facts: sum("facts"),
  receipts: sum("receipts"),
  verified: sum("verified"),
};
await writeFile(path.join(OUT, "sdk.json"), JSON.stringify({ totals, rows, errors }, null, 2));
console.log(totals);
