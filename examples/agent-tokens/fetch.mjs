// Saves the raw HTML of every page in pages.json, once, so all arms read the same bytes.
// One request at a time, 2 seconds apart. A page already saved is never fetched again.
//   node examples/agent-tokens/fetch.mjs --pages <pages.json> --out <data folder>
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({ options: { pages: { type: "string" }, out: { type: "string" } } });
if (!args.pages || !args.out) {
  console.error("Usage: node fetch.mjs --pages <pages.json> --out <data folder>");
  process.exit(1);
}
const { pages } = JSON.parse(await readFile(args.pages, "utf8"));
const dir = path.join(args.out, "html");
await mkdir(dir, { recursive: true });
const indexFile = path.join(args.out, "html-index.json");
const index = existsSync(indexFile) ? JSON.parse(await readFile(indexFile, "utf8")) : [];

let fetched = 0;
for (const [i, page] of pages.entries()) {
  if (index.some((e) => e.url === page.url)) continue;
  if (fetched++ > 0) await new Promise((r) => setTimeout(r, 2_000));
  const res = await fetch(page.url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; page-reader/1.0)", Accept: "text/html" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    // Stop on the first refusal instead of asking the site again and again.
    console.error(`HTTP ${res.status} on page ${i}; stopped.`);
    process.exit(1);
  }
  const html = await res.text();
  const file = `${String(i).padStart(3, "0")}.html`;
  await writeFile(path.join(dir, file), html);
  index.push({ url: page.url, file, chars: html.length, fetched_at: new Date().toISOString() });
  await writeFile(indexFile, JSON.stringify(index, null, 2));
}
console.log(`${index.length} of ${pages.length} pages saved, ${fetched} fetched now.`);
