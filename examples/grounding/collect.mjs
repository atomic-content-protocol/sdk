// LAB-1848, step 1 (no API key): pick 50 public link cards that already carry a summary,
// fetch each card's source page with the SDK's own extractor, and save the sample.
// Public pages only. Writes sample.json next to this file.
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SDK = fileURLToPath(new URL("../../packages", import.meta.url)); // this repo's built packages (npx turbo build)
const { fetchPageForUrl, isExtractionTooThin } = await import(`${SDK}/core/dist/index.js`);

const ORIGIN = "https://stacklist.com";
const TARGET = 50;
const PER_STACK = 3;
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "out"); // outputs, git-ignored
const UA = { "user-agent": "Mozilla/5.0 (compatible; stacklist-grounding-experiment)" };

const text = async (url, accept) => {
  try {
    const res = await fetch(url, { headers: { ...UA, ...(accept ? { accept } : {}) }, signal: AbortSignal.timeout(25_000) });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
};

// The twin's front matter values are double-quoted with \ and " escaped (card-markdown.ts fmValue).
const fm = (md, key) => {
  const m = md.match(new RegExp(`^${key}: "((?:[^"\\\\]|\\\\.)*)"$`, "m"));
  return m ? m[1].replace(/\\(.)/g, "$1") : null;
};

const sitemaps = ["sitemap-stacks.xml", "sitemap-stacks-2.xml"];
const stacks = [];
for (const s of sitemaps) {
  const xml = (await text(`${ORIGIN}/${s}`)) ?? "";
  stacks.push(...[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
}
// Deterministic spread across the whole sitemap, not the first N stacks.
const stride = Math.max(1, Math.floor(stacks.length / 400));
const order = stacks.filter((_, i) => i % stride === 0);

const sample = [];
const skipped = { no_summary: 0, not_link: 0, fetch_failed: 0, thin: 0, duplicate_source: 0 };
const seenCards = new Set();
const seenSources = new Set();

for (const stackUrl of order) {
  if (sample.length >= TARGET) break;
  const html = await text(stackUrl, "text/html");
  if (!html) continue;
  const ids = [...new Set([...html.matchAll(/href="\/card\/([A-Za-z0-9_-]+)"/g)].map((m) => m[1]))];
  let taken = 0;
  for (const id of ids) {
    if (taken >= PER_STACK || sample.length >= TARGET) break;
    if (seenCards.has(id)) continue;
    seenCards.add(id);
    const twin = await text(`${ORIGIN}/api/public/card/${id}.md`);
    if (!twin) continue;
    const summary = fm(twin, "summary");
    const source = fm(twin, "source_url");
    if (!summary) { skipped.no_summary++; continue; }
    if (!source) { skipped.not_link++; continue; }
    if (seenSources.has(source)) { skipped.duplicate_source++; continue; }
    let page;
    try {
      page = await fetchPageForUrl(source);
    } catch (err) {
      skipped.fetch_failed++;
      continue;
    }
    if (!page?.text || isExtractionTooThin(page.text, page.title)) { skipped.thin++; continue; }
    seenSources.add(source);
    sample.push({
      card_id: id,
      stack_url: stackUrl,
      card_title: fm(twin, "title"),
      source_url: source,
      fetched_url: page.url,
      fetched_at: new Date().toISOString(),
      page_title: page.title ?? null,
      page_text: page.text,
      existing_summary: summary,
    });
    taken++;
    process.stderr.write(`\r${sample.length}/${TARGET} cards`);
  }
}

const out = {
  experiment: "LAB-1848",
  collected_at: new Date().toISOString(),
  extractor: "@atomic-content-protocol/core fetchPageForUrl (repo build)",
  stacks_in_sitemaps: stacks.length,
  cards_examined: seenCards.size,
  skipped,
  cards: sample,
};
await mkdir(HERE, { recursive: true });
await writeFile(path.join(HERE, "sample.json"), JSON.stringify(out, null, 2));
console.error(`\nsaved ${sample.length} cards; examined ${seenCards.size}; skipped ${JSON.stringify(skipped)}`);
