import dns from "node:dns";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkPage, parseACO, serializeACO, validateACO } from "@atomic-content-protocol/core";
import { ProviderRouter } from "@atomic-content-protocol/enrichment";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleWithACP } from "../worker/serve.js";
import { type BuildOptions, buildSiteACOs, MANIFEST_PATH, type Manifest, pagesFromSitemap } from "./index.js";

// End to end with a stubbed model: a local site is built from its local address, served behind the
// edge handler, and read back with core's own `checkPage` through its real fetch. Only DNS and the
// connection are redirected, so the guard, the extraction and the links are the ones a reader gets.

const ORIGIN = "https://demo.example";
const HOURS = "We open at 7:00 every morning, Tuesday to Sunday";
const ADDRESS = "Find us at 12 Harbour Street, next to the old mill";
const html = (main: string) =>
  `<html><head><title>Demo Bakery</title><script>var x = 1</script></head><body><nav>Home</nav>` +
  `<main><h1>Demo <b>Bakery</b></h1>${main}</main><footer>Footer</footer></body></html>`;
const filler = `<p>${"Bread is baked in small batches and sold until it runs out. ".repeat(10)}</p>`;
const bakery = html(`<p>We open at <b>7:00</b> every morning, Tuesday&nbsp;to Sunday.</p><p>${ADDRESS}.</p>${filler}`);

const goodFacts = [
  { type: "hours", value: "7:00 every morning", passage: HOURS },
  { type: "location", value: "12 Harbour Street", passage: ADDRESS },
];
const writtenSummary = { sentences: [{ sentence: "The bakery opens at 7:00 every morning.", passages: [1] }] };
const unified = {
  tags: ["bakery"],
  summary: "An ordinary summary.",
  classification: "reference",
  key_entities: [{ type: "organization", name: "Demo Bakery" }],
  language: "en",
};

describe("facts and summaries with receipts", () => {
  let dir: string;
  let server: Server;
  let local: string;
  let site: Record<string, string>;
  /** What the stubbed model answers, by schema name. An Error is thrown. */
  let answers: Record<string, unknown>;
  let calls: string[];
  let logs: string[];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "acp-web-facts-"));
    site = { "/": bakery };
    answers = {
      extract_facts: { facts: goodFacts },
      pick_passages: { passages: [HOURS, ADDRESS] },
      write_summary: writtenSummary,
      unified_enrichment: unified,
    };
    calls = [];
    logs = [];

    vi.spyOn(ProviderRouter, "fromConfig").mockImplementation(
      () =>
        new ProviderRouter([
          {
            name: "stub",
            model: "stub-model",
            complete: async () => "",
            structuredComplete: async <T>(_prompt: string, schema: { name: string }) => {
              const name = schema.name in answers ? schema.name : "unified_enrichment";
              calls.push(name);
              if (answers[name] instanceof Error) throw answers[name];
              return answers[name] as T;
            },
          },
        ])
    );

    const files = async (request: Request): Promise<Response> => {
      const { pathname } = new URL(request.url);
      if (pathname === "/sitemap.xml")
        return new Response(
          Object.keys(site)
            .map((p) => `<loc>${ORIGIN}${p}</loc>`)
            .join("")
        );
      if (site[pathname]) return new Response(site[pathname], { headers: { "content-type": "text/html" } });
      const file = await readFile(path.join(dir, pathname), "utf8").catch(() => null);
      return file && pathname.endsWith(".md")
        ? new Response(file, { headers: { "content-type": "text/markdown" } })
        : new Response("", { status: 404 });
    };
    server = createServer(async (req, res) => {
      const request = new Request(`${ORIGIN}${req.url}`, { headers: { accept: req.headers.accept ?? "*/*" } });
      const response = await handleWithACP(request, { fetchPage: files });
      response.headers.forEach((value, name) => {
        res.setHeader(name, value);
      });
      res.writeHead(response.status).end(await response.text());
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    vi.spyOn(dns.promises, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => realFetch(input.replace(ORIGIN, local), init));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await new Promise((done) => server.close(done));
    await rm(dir, { recursive: true, force: true });
  });

  const build = (options: Partial<BuildOptions> = {}) =>
    buildSiteACOs({
      pages: pagesFromSitemap(local),
      origin: ORIGIN,
      outDir: dir,
      author: { id: "demo.example", name: "Demo Bakery" },
      enrich: { anthropicApiKey: "not-a-key" },
      log: (line) => logs.push(line),
      ...options,
    });
  const object = async (file = "index.md") => parseACO(await readFile(path.join(dir, file), "utf8"));
  const check = async (pagePath = "/") => {
    const result = await checkPage(`${ORIGIN}${pagePath}`);
    if (result.status !== "checked") throw new Error(JSON.stringify(result));
    return result;
  };
  /** Rewrites the built site as an older version left it: enriched, with no facts, receipts or record of them. */
  const asBuiltBefore = async (frontmatter: Record<string, unknown> = {}) => {
    const { frontmatter: now, body } = await object();
    const { facts: _f, receipts: _r, receipts_version: _v, ...rest } = now;
    const old = { ...rest, acp_version: "0.2", summary: "An old summary.", ...frontmatter };
    await writeFile(path.join(dir, "index.md"), serializeACO(old, body));
    const manifest = JSON.parse(await readFile(path.join(dir, MANIFEST_PATH), "utf8")) as Manifest;
    for (const entry of manifest.pages) delete entry.receipts;
    await writeFile(path.join(dir, MANIFEST_PATH), JSON.stringify(manifest));
    calls.length = 0;
  };

  it("builds an object whose every quote is verified on the served page, in four model calls", async () => {
    const manifest = await build();
    expect(calls).toEqual(["extract_facts", "pick_passages", "write_summary", "unified_enrichment"]);
    expect(manifest.pages[0]).toMatchObject({ status: "new", receipts: 3 });

    const { frontmatter, body } = await object();
    expect(validateACO(frontmatter, body).valid).toBe(true);
    expect(frontmatter).toMatchObject({ source_url: `${ORIGIN}/`, tags: ["bakery"], receipts_version: 1 });
    expect(frontmatter).not.toHaveProperty("fetch_status");
    expect(JSON.stringify(frontmatter)).not.toContain("127.0.0.1");

    const result = await check();
    expect(result.warnings).toEqual([]);
    expect(result.claims.map((c) => [c.kind, c.verdict, c.receipts[0].result.status])).toEqual([
      ["fact", "confirmed", "verified"],
      ["fact", "confirmed", "verified"],
      ["sentence", "quote_found", "verified"],
    ]);
    expect(result.claims[0].receipts[0].receipt).toMatchObject({
      url: `${ORIGIN}/`,
      extractor: "acp-core-extract/3",
    });
  });

  it.each(["/hours", "/hours/"])("links the page %s and its object both ways", async (pagePath) => {
    site = { [pagePath]: bakery };
    await build();
    const result = await check(pagePath);
    expect(result).toMatchObject({ page: `${ORIGIN}${pagePath}`, object: `${ORIGIN}/hours.md`, warnings: [] });
    expect(result.claims.every((c) => c.receipts[0].result.status === "verified")).toBe(true);
  });

  it("makes receipts for a path a folder gives with a space in it", async () => {
    await build({ pages: [{ path: "/opening hours", html: bakery }] });
    const { facts } = (await object("opening hours.md")).frontmatter as { facts: { receipt: { url: string } }[] };
    expect(facts[0].receipt.url).toBe(`${ORIGIN}/opening%20hours`);
  });

  it("a page that changed after the build reads as quote_gone, and the next build replaces its facts", async () => {
    await build();
    const before = (await object()).frontmatter;
    site["/"] = bakery.replace("7:00", "8:00");
    expect((await check()).claims.map((c) => c.verdict)).toEqual(["quote_gone", "confirmed", "quote_gone"]);

    const passage = HOURS.replace("7:00", "8:00");
    answers.extract_facts = { facts: [{ type: "hours", value: "8:00 every morning", passage }] };
    answers.pick_passages = { passages: [passage] };
    expect((await build()).pages[0]).toMatchObject({ status: "changed", receipts: 2 });
    const { frontmatter } = await object();
    expect(frontmatter).toMatchObject({ id: before.id, created: before.created });
    const [fact] = (await check()).claims;
    expect(fact).toMatchObject({ text: "8:00 every morning", verdict: "confirmed" });
    // The receipt says when the page was read, not when the object was first made.
    expect(Date.parse(fact.receipts[0].receipt.read_at)).toBeGreaterThan(Date.parse(String(before.created)));
  });

  it("a changed page built without enrichment keeps no quotes from the old text", async () => {
    await build();
    site["/"] = bakery.replace("7:00", "8:00");
    await build({ enrich: false });
    expect((await check()).claims).toEqual([]);
  });

  it("drops a quote that is not on the page, and a value its quote does not state", async () => {
    answers.extract_facts = {
      facts: [
        { type: "price", value: "2 euros", passage: "A loaf of sourdough costs 2 euros all week" },
        { type: "hours", value: "9:00 every morning", passage: HOURS },
        goodFacts[1],
      ],
    };
    answers.pick_passages = { passages: ["Voted the best bakery in the whole country"] };
    const manifest = await build();
    expect(calls).toEqual(["extract_facts", "pick_passages", "unified_enrichment"]);
    expect(manifest.pages[0].receipts).toBe(1);
    expect((await object()).frontmatter.summary).toBe("An ordinary summary.");
    expect((await check()).claims.map((c) => [c.text, c.verdict])).toEqual([["12 Harbour Street", "confirmed"]]);
  });

  it("a page with no usable facts is a valid object, and is not asked again", async () => {
    answers.extract_facts = { facts: [] };
    answers.pick_passages = { passages: [] };
    expect((await build()).pages[0].receipts).toBe(0);
    expect((await object()).frontmatter).not.toHaveProperty("facts");
    expect((await check()).claims).toEqual([]);

    calls.length = 0;
    expect((await build({ backfill: true })).pages[0]).toMatchObject({ status: "unchanged", receipts: 0 });
    expect(calls).toEqual([]);
  });

  it("makes no model call without enrichment or for an unchanged page", async () => {
    await build({ enrich: false });
    expect(ProviderRouter.fromConfig).not.toHaveBeenCalled();
    expect((await build({ enrich: false, backfill: true })).pages[0].status).toBe("unchanged");
    expect(ProviderRouter.fromConfig).not.toHaveBeenCalled();
    await rm(path.join(dir, MANIFEST_PATH));
    await build();
    calls.length = 0;
    const first = await readFile(path.join(dir, "index.md"), "utf8");
    expect((await build()).pages[0]).toMatchObject({ status: "unchanged", receipts: 3 });
    expect(await readFile(path.join(dir, "index.md"), "utf8")).toBe(first);
    expect(calls).toEqual([]);
  });

  it("leaves a page built before facts alone, says so, and adds them once with backfill", async () => {
    await build();
    const { id, created } = (await object()).frontmatter;
    await asBuiltBefore();

    expect((await build()).pages[0].status).toBe("unchanged");
    expect(calls).toEqual([]);
    expect(logs.at(-1)).toContain("1 unchanged pages were never read for facts");

    expect((await build({ backfill: true })).pages[0]).toMatchObject({ status: "changed", receipts: 3 });
    // Its tags and the rest were already there, so Unified has nothing to ask.
    expect(calls).toEqual(["extract_facts", "pick_passages", "write_summary"]);
    expect((await object()).frontmatter).toMatchObject({ id, created, acp_version: "0.3" });
    expect((await check()).claims.map((c) => c.verdict)).toEqual(["confirmed", "confirmed", "quote_found"]);

    calls.length = 0;
    await build({ backfill: true });
    expect(calls).toEqual([]);
  });

  it("backfill keeps a summary a person wrote", async () => {
    await build();
    await asBuiltBefore({ summary: "Written by hand.", provenance: {} });
    await build({ backfill: true });
    expect((await object()).frontmatter.summary).toBe("Written by hand.");
    expect(calls).toEqual(["extract_facts"]);
  });

  it("a failed call keeps what the others made, and backfill finishes the page", async () => {
    await build();
    await asBuiltBefore();
    for (const name of ["pick_passages", "unified_enrichment"]) answers[name] = new Error("overloaded");
    const manifest = await build({ backfill: true });
    expect(logs.join("\n")).toContain("enrichment failed for / (grounded-summary)");
    expect(manifest.pages[0]).not.toHaveProperty("receipts");
    expect((await object()).frontmatter).toMatchObject({ summary: "An old summary.", facts: [{}, {}] });

    answers.pick_passages = { passages: [HOURS] };
    calls.length = 0;
    expect((await build({ backfill: true })).pages[0].receipts).toBe(3);
    expect(calls).toEqual(["pick_passages", "write_summary"]);
  });
});
