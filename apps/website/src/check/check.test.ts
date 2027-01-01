import assert from "node:assert/strict";
import type { LookupAddress } from "node:dns";
import { createServer, request as httpRequest, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";
import {
  computeContentHash,
  computeTokenCounts,
  extractPageFromHtml,
  type Receipt,
  receiptFor,
  recheckReceipts,
} from "@atomic-content-protocol/core";
import type { CheckResponse } from "./claims.ts";
import { readInput } from "./claims.ts";
import { cardIdFrom, handleCheck, MAX_PAGES } from "./handler.ts";
import { checkInBrowser } from "./in-browser.ts";
import { createHash } from "./node-crypto.ts";
import { MAX_PAGE_BYTES, PageError, type SafeFetchOptions, safeFetch } from "./safe-fetch.ts";

// ---------------------------------------------------------------------------
// A made-up site on loopback. `resolve` is the DNS answer under test. The transport runs the real
// `lookup` the socket would use, and only if that lets an address through goes to the local server.
// ---------------------------------------------------------------------------

const PUBLIC: LookupAddress[] = [{ address: "93.184.216.34", family: 4 }];
const servers: Server[] = [];
after(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

async function site(listener: RequestListener, resolve = async (_host: string) => PUBLIC) {
  const hits: string[] = [];
  const connected: string[] = [];
  let lookups = 0;
  const server = createServer((req, res) => {
    hits.push(`${req.headers.host}${req.url}`);
    listener(req, res);
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  const options: SafeFetchOptions = {
    resolve: async (host) => {
      lookups++;
      return resolve(host);
    },
    request: (url, { lookup, ...rest }, onResponse) =>
      httpRequest(
        {
          ...rest,
          host: url.hostname,
          port,
          path: url.pathname,
          headers: { ...rest.headers, host: url.hostname },
          lookup: (host, opts, done) =>
            lookup?.(host, { ...opts, all: true }, (err, addresses) => {
              if (err) return done(err, "", 0);
              connected.push(...(addresses as LookupAddress[]).map((a) => a.address));
              if (opts.all) done(null, [{ address: "127.0.0.1", family: 4 }]);
              else done(null, "127.0.0.1", 4);
            }),
        },
        onResponse
      ),
  };
  return { options, hits, connected, lookups: () => lookups };
}

const refused = (code: PageError["code"]) => (err: unknown) => err instanceof PageError && err.code === code;

const QUOTE = "The inn has 27 guest rooms on two floors";
const FILLER = "Breakfast is served every morning in the old farmhouse kitchen beside the garden. ".repeat(8);
const HTML = `<html><head><title>Rooms</title></head><body><article><p>${QUOTE}.</p><p>${FILLER}</p></article></body></html>`;
const PAGE_URL = "https://inn.example.com/rooms";
const PAGE_TEXT = extractPageFromHtml(HTML, PAGE_URL).text;
const RECEIPT = receiptFor(QUOTE, { text: PAGE_TEXT, url: PAGE_URL, readAt: "2026-12-23T08:00:00Z" }) as Receipt;
const aco = (receipt: unknown = RECEIPT, value = "27 guest rooms") => ({
  title: "An inn",
  facts: [{ type: "capacity", value, receipt }],
});

const html =
  (body: string): RequestListener =>
  (_req, res) => {
    res.writeHead(200, { "content-type": "text/html" }).end(body);
  };

const post = (body: unknown, options: SafeFetchOptions = {}) =>
  handleCheck(
    new Request("https://x.test/api/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    options
  );
const answer = async (body: unknown, options?: SafeFetchOptions) =>
  (await (await post(body, options)).json()) as CheckResponse;
const first = (response: CheckResponse) => response.claims[0]?.checks[0];

// ---------------------------------------------------------------------------
// Fetch guard
// ---------------------------------------------------------------------------

test("refuses non-https, credentials, ports and private IP literals before connecting", async () => {
  const { options, hits } = await site(html(HTML));
  await assert.rejects(safeFetch("http://inn.example.com/", options), refused("not_https"));
  for (const url of [
    "https://user:pass@inn.example.com/",
    "https://inn.example.com:8443/",
    "https://127.0.0.1/",
    "https://2130706433/",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.5/",
    "https://[::1]/",
    "https://[::ffff:10.0.0.5]/",
    "https://[fd00::1]/",
  ]) {
    await assert.rejects(safeFetch(url, options), refused("address"), url);
  }
  assert.deepEqual(hits, []);
});

test("refuses a host that resolves to a private address, also beside a public one", async () => {
  for (const address of ["127.0.0.1", "10.0.0.5", "169.254.169.254"]) {
    const { options, hits } = await site(html(HTML), async () => [...PUBLIC, { address, family: 4 }]);
    await assert.rejects(safeFetch(PAGE_URL, options), refused("address"));
    assert.deepEqual(hits, []);
  }
});

test("DNS rebinding: resolves once and connects only to the address it checked", async () => {
  let answers = 0;
  const rebind = async () => (answers++ === 0 ? PUBLIC : [{ address: "127.0.0.1", family: 4 }]);
  const { options, connected, lookups } = await site(html(HTML), rebind);
  await safeFetch(PAGE_URL, options);
  assert.equal(lookups(), 1);
  assert.deepEqual(connected, ["93.184.216.34"]);
  // The second request meets the private answer, and is refused instead of served from a cached check.
  await assert.rejects(safeFetch(PAGE_URL, options), refused("address"));
});

test("the real https transport takes its address from the checked lookup", async () => {
  let asked = 0;
  const resolve = async () => {
    asked++;
    return [{ address: "127.0.0.1", family: 4 }];
  };
  await assert.rejects(safeFetch(PAGE_URL, { resolve }), refused("address"));
  assert.equal(asked, 1);
});

test("every redirect hop is checked: private name, private IP, http, and at most 3 hops", async () => {
  const to =
    (location: string): RequestListener =>
    (req, res) => {
      if (req.headers.host === "internal.example.com") return void res.end("secret");
      res.writeHead(302, { location }).end();
    };
  const dns = async (host: string) => (host === "internal.example.com" ? [{ address: "10.0.0.5", family: 4 }] : PUBLIC);
  for (const [location, code] of [
    ["https://internal.example.com/", "address"],
    ["https://127.0.0.1/", "address"],
    ["http://inn.example.com/", "not_https"],
  ] as const) {
    const { options, hits } = await site(to(location), dns);
    await assert.rejects(safeFetch(PAGE_URL, options), refused(code), location);
    assert.equal(hits.length, 1);
  }
  const loop = await site(to("/again"));
  await assert.rejects(safeFetch(PAGE_URL, loop.options), refused("redirects"));
  assert.equal(loop.hits.length, 4);
});

test("refuses an oversized body: declared, streamed, and after decompression", async () => {
  const big = "a".repeat(MAX_PAGE_BYTES + 1);
  const bodies: RequestListener[] = [
    (_req, res) => res.writeHead(200, { "content-type": "text/html", "content-length": big.length }).end(big),
    (_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.write(big);
      res.end();
    },
    (_req, res) => res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync(big)),
  ];
  for (const body of bodies) {
    const { options } = await site(body);
    await assert.rejects(safeFetch(PAGE_URL, options), refused("too_large"));
  }
  const zipped = await site((_req, res) =>
    res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync(HTML))
  );
  assert.equal((await safeFetch(PAGE_URL, zipped.options)).text, HTML);
});

test("gives up on a slow body, plain or compressed", async () => {
  for (const encoding of ["identity", "gzip"]) {
    const { options } = await site((_req, res) => {
      res.writeHead(200, { "content-type": "text/html", "content-encoding": encoding });
      res.write(encoding === "gzip" ? gzipSync(HTML).subarray(0, 20) : "<html>");
    });
    const started = Date.now();
    await assert.rejects(safeFetch(PAGE_URL, { ...options, signal: AbortSignal.timeout(150) }), refused("timeout"));
    assert.ok(Date.now() - started < 2_000);
  }
});

// ---------------------------------------------------------------------------
// Endpoint
// ---------------------------------------------------------------------------

test("statuses match a local recheckReceipts run, and the page is never echoed", async () => {
  const changed = HTML.replace("old farmhouse", "new farmhouse");
  const without = HTML.replace(QUOTE, "The inn has many rooms");
  for (const [body, status] of [
    [HTML, "verified"],
    [changed, "still_stated"],
    [without, "gone"],
  ] as const) {
    const { options } = await site(html(body));
    const response = await post({ aco: aco() }, options);
    const text = await response.text();
    const [local] = await recheckReceipts([RECEIPT], { fetchPage: async (url) => extractPageFromHtml(body, url) });
    assert.equal(first(JSON.parse(text))?.status, status);
    assert.equal(local?.status, status);
    if (status === "gone") assert.match(text, /may have served us a different page/);
    assert.ok(!text.includes("garden"));
    assert.match(response.headers.get("content-type") ?? "", /^application\/json/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  }
});

test("a blocked or shell page is cannot_check, never a pass, and is not counted as read", async () => {
  const shell = `<html><head><title>Rooms</title></head><body><p>${QUOTE}</p></body></html>`;
  const blocked: RequestListener = (_req, res) => res.writeHead(403, { "content-type": "text/html" }).end(HTML);
  for (const [listener, reason] of [
    [html(shell), "blocked_or_thin"],
    [blocked, "fetch_failed"],
  ] as const) {
    const { options } = await site(listener);
    const result = await answer({ aco: aco() }, options);
    assert.equal(first(result)?.status, "cannot_check");
    assert.equal(first(result)?.reason, reason);
    assert.deepEqual(result.pages, { read: 0, total: 1 });
    assert.equal(result.tokens.html, null);
  }
});

test("a quote missing from the part of a long page that was read is cannot_check, not gone", async () => {
  const long = HTML.replace(QUOTE, "The inn").replace(FILLER, FILLER.repeat(200));
  const { options } = await site(html(long));
  const check = first(await answer({ aco: aco() }, options));
  assert.deepEqual([check?.status, check?.reason], ["cannot_check", "truncated"]);
  assert.match(check?.message ?? "", /too long/);
});

test("an internal address is refused without naming it", async () => {
  const { options } = await site(html(HTML), async () => [{ address: "10.0.0.5", family: 4 }]);
  const text = await (await post({ aco: aco() }, options)).text();
  assert.match(text, /cannot_check/);
  assert.doesNotMatch(text, /10\.0\.0\.5|private|lookup/i);
});

test("a public card gives the quote only: found, or cannot check, never verified or gone", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const card = {
    type: "card",
    title: "An inn",
    source_url: PAGE_URL,
    aco: {
      summary: "It has rooms. It is nice.",
      facts: [
        { type: "capacity", value: "27 guest rooms", quote: QUOTE, url: PAGE_URL, read_at: "2026-12-23T08:00:00Z" },
      ],
      summary_receipts: [{ text: "It has rooms.", quotes: [{ quote: "no such words here", url: PAGE_URL }] }],
    },
  };
  const { options, hits } = await site((req, res) => {
    if (req.headers.host === "stacklist.com") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(card));
    } else html(HTML)(req, res);
  });
  const result = await answer({ url: `https://cards.example.com/card/${id}.md` }, options);
  // The card is read from Stacklist whatever host the link names, and the shared source page once.
  assert.deepEqual(hits, [`stacklist.com/api/public/card/${id}.json`, "inn.example.com/rooms"]);
  assert.deepEqual(
    result.claims.map(({ checks: [check] }) => [check?.basis, check?.status, check?.reason]),
    [
      ["quote", "still_stated", undefined],
      ["quote", "cannot_check", "extractor_changed"],
    ]
  );
  assert.deepEqual(result.unbacked, ["It is nice."]);
  assert.equal(result.card_url, `https://stacklist.com/card/${id}`);
});

test("token view matches computeTokenCounts for the same text", async () => {
  const { options } = await site(html(HTML));
  const { tokens, facts_first } = await answer({ aco: aco() }, options);
  const count = async (text: string) => (await computeTokenCounts(text)).approximate;
  assert.deepEqual(tokens, {
    html: await count(HTML),
    markdown: await count(PAGE_TEXT),
    facts_first: await count(facts_first),
  });
});

test("refuses other methods, other content types, large input, too many pages and quotes", async () => {
  assert.equal((await handleCheck(new Request("https://x.test/api/check"))).status, 405);
  const form = new Request("https://x.test/api/check", { method: "POST", body: "{}" });
  assert.equal((await handleCheck(form)).status, 415);
  const { options, hits } = await site(html(HTML));
  const facts = (n: number, url: (i: number) => string) => ({
    facts: Array.from({ length: n }, (_, i) => ({ type: "a", value: "b", receipt: { ...RECEIPT, url: url(i) } })),
  });
  for (const body of [
    "not json",
    "null",
    "{}",
    JSON.stringify({ aco: "x".repeat(300_000) }),
    { aco: [] },
    { aco: { summary: "No quotes." } },
    { url: "https://stacklist.com/stack/abc" },
    { aco: facts(MAX_PAGES + 1, (i) => `https://p${i}.example.com/`) },
    { aco: facts(61, () => PAGE_URL) },
  ]) {
    const response = await post(body, options);
    assert.equal(response.status, 400);
    assert.equal(typeof ((await response.json()) as { error: string }).error, "string");
  }
  assert.deepEqual(hits, []);
});

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

test("cardIdFrom reads the page link and its .md and .json copies", () => {
  const id = "0a1b2c3d-0000-4000-8000-00000000000f";
  for (const link of [
    `https://stacklist.com/card/${id}`,
    `https://stacklist.com/card/${id}/?x=1#y`,
    `https://stacklist.com/api/public/card/${id}.json`,
    `https://stacklist.com/api/public/card/${id.toUpperCase()}.md`,
  ]) {
    assert.equal(cardIdFrom(link), id);
  }
  assert.throws(() => cardIdFrom(`https://stacklist.com/card/${id}x`));
});

test("a summary entry no longer at its offsets is ignored and its text shown as unbacked", () => {
  const summary = "It has 27 rooms. It was edited.";
  const entry = { start: 0, end: 16, text: "It has 27 rooms.", receipts: [RECEIPT] };
  const stale = { start: 17, end: 30, text: "It was older.", receipts: [RECEIPT] };
  const input = readInput({ frontmatter: { summary, receipts: { summary: [entry, stale] } } });
  assert.deepEqual(
    input.claims.map((c) => c.text),
    ["It has 27 rooms."]
  );
  assert.deepEqual(input.unbacked, ["It was edited."]);
});

test("a fact whose quote does not state its value is flagged", () => {
  const check = (value: string) =>
    checkInBrowser(JSON.stringify(aco(RECEIPT, value)), PAGE_TEXT).claims[0]?.value_in_quote;
  assert.equal(check("27 guest rooms"), true);
  assert.equal(check("72 guest rooms"), false);
});

// ---------------------------------------------------------------------------
// Browser-only mode
// ---------------------------------------------------------------------------

test("browser mode: exact text verifies, copied text is found across line breaks, other text is no answer", () => {
  const status = (text: string, receipt: unknown = RECEIPT) =>
    first(checkInBrowser(JSON.stringify(aco(receipt)), text));
  assert.equal(status(PAGE_TEXT)?.status, "verified");
  assert.equal(
    status(`Menu\n${HTML.replace(/<[^>]+>/g, "\n").replace("guest rooms", "guest\nrooms")}`)?.status,
    "still_stated"
  );
  assert.equal(status(FILLER)?.status, "cannot_check");
  assert.equal(status(QUOTE)?.reason, "blocked_or_thin");
  assert.equal(status(PAGE_TEXT, { ...RECEIPT, start: 1 })?.reason, "malformed");
});

test("the browser's hash equals core's", () => {
  const text = "Zażółć 🏨 rooms";
  assert.equal(`sha256:${createHash("sha256").update(text).digest("hex")}`, computeContentHash(text));
});
