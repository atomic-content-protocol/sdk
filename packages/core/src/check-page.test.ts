import { afterEach, describe, expect, it, vi } from "vitest";
import { type CheckPageOptions, checkPage, MAX_RECEIPTS, MAX_SOURCE_PAGES } from "./check-page.js";
import { createACO, serializeACO } from "./index.js";
import { passed, report } from "./report.js";
import type { Receipt } from "./schema/receipt.schema.js";
import { receiptFor } from "./utils/receipts.js";

const PAGE = "https://inn.test/rooms";
const OBJECT = "https://inn.test/o/1.md";
const TEXT = `The inn has 27 guest rooms on two floors. ${"Breakfast is served in the old mill every morning. ".repeat(12)}`;
const LINK = '</o/1.md>; rel="alternate"; type="text/markdown"';

const receipt = (quote = "The inn has 27 guest rooms on two floors", url = PAGE) =>
  receiptFor(quote, { text: TEXT, url, readAt: "2027-01-01T08:00:00Z" }) as Receipt;
const fact = (value = "27 guest rooms", r = receipt()) => ({ type: "capacity", value, receipt: r });

async function object(frontmatter: Record<string, unknown> = {}) {
  const aco = await createACO({
    body: "The inn.",
    source_type: "link",
    author: { id: "inn", name: "The Inn" },
    frontmatter: { source_url: PAGE, agent_accessible: true, receipts_version: 1, facts: [fact()], ...frontmatter },
  });
  return serializeACO(aco.frontmatter, aco.body);
}

interface Site {
  link?: string | null;
  html?: string;
  md?: string;
  canonical?: string | null;
  source?: string;
}

/** A site, and every address the reader asked it for. */
function site({ link = LINK, html = "<h1>Rooms</h1>", md = "", canonical, source = TEXT }: Site) {
  const asked: string[] = [];
  const options: CheckPageOptions = {
    fetchDocument: async (url) => {
      asked.push(url);
      return url === OBJECT
        ? {
            url,
            text: md,
            contentType: "text/markdown; charset=utf-8",
            link: canonical === undefined ? `<${PAGE}>; rel="canonical"` : canonical,
          }
        : { url, text: html, contentType: "text/html", link };
    },
    fetchPage: async (url) => {
      asked.push(url);
      return { url, text: source, fetchedWith: "fetch" };
    },
  };
  return { asked, options, check: (url = PAGE) => checkPage(url, options) };
}

async function checked(s: Site) {
  const check = await site(s).check();
  if (check.status !== "checked") throw new Error(`expected checked, got ${JSON.stringify(check)}`);
  return check;
}

describe("checkPage", () => {
  it("finds, validates and rechecks an object from the page address alone", async () => {
    const check = await checked({ md: await object() });
    expect(check).toMatchObject({ page: PAGE, object: OBJECT, speaker: "inn.test", warnings: [] });
    expect(check.claims).toMatchObject([
      { kind: "fact", type: "capacity", verdict: "confirmed", receipts: [{ result: { status: "verified" } }] },
    ]);
    expect(passed(check)).toBe(true);
  });

  it("catches a false value with a real quote, and an altered quote", async () => {
    const altered = { ...receipt(), quote: "The inn has 72 guest rooms on two floors" };
    const check = await checked({
      md: await object({ facts: [fact("72 guest rooms"), fact("72 guest rooms", altered)] }),
    });
    expect(check.claims.map((claim) => claim.verdict)).toEqual(["not_in_quote", "quote_gone"]);
    expect(passed(check)).toBe(false);
  });

  it("does not pass a claim whose page cannot be judged", async () => {
    const check = await checked({ md: await object(), source: "Please enable JavaScript" });
    expect(check.claims.map((claim) => claim.verdict)).toEqual(["cannot_check"]);
    expect(passed(check)).toBe(false);
  });

  it("says only that a sentence's quotes were found, and ignores an entry no longer in the summary", async () => {
    const summary = "It is a small inn.";
    const entry = { start: 0, end: summary.length, text: summary, receipts: [receipt()] };
    const check = await checked({
      md: await object({
        facts: [],
        summary,
        receipts: { summary: [entry, { ...entry, text: "It is a large inn." }] },
      }),
    });
    expect(check.claims).toMatchObject([{ kind: "sentence", text: summary, verdict: "quote_found" }]);
  });

  it("warns about an object that is not meant for agents or does not link back", async () => {
    const check = await checked({ md: await object({ agent_accessible: false }), canonical: null });
    expect(check.warnings.join(" ")).toMatch(/agent_accessible.*canonical/);
  });

  it("tells ordinary Markdown, an invalid object and a page with no link apart", async () => {
    const edited = (await object()).replace("The inn.", "The inn, edited.");
    expect(await site({ md: "# Just a page" }).check()).toMatchObject({ status: "not_an_object", object: OBJECT });
    expect(await site({ md: "---\ntitle: A page\n---\n" }).check()).toMatchObject({ status: "not_an_object" });
    expect(await site({ md: "---\na: [\n---\n" }).check()).toMatchObject({ status: "invalid" });
    expect(await site({ md: edited }).check()).toMatchObject({
      status: "invalid",
      errors: [expect.stringContaining("content_hash")],
    });
    expect(await site({ link: null }).check()).toEqual({ page: PAGE, status: "no_link" });
  });

  it("reads frontmatter only after a line that is exactly ---", async () => {
    const md = (await object()).replace(/^---/, "---other");
    expect(await site({ md }).check()).toMatchObject({ status: "not_an_object" });
  });

  it("accepts the object's own address", async () => {
    expect(await site({ md: await object() }).check(OBJECT)).toMatchObject({ status: "checked", object: OBJECT });
  });
});

describe("finding the link", () => {
  const found = async (s: Site) => (await site(s).check()).status !== "no_link";

  it.each([
    ["after another link", `</a,b;c>; rel="describedby"; title="x, <y>", ${LINK}`],
    [
      "with other rel values, case and parameters",
      '</o/1.md>; TYPE=Text/Markdown; rel=\'x\'; rel=x, </o/1.md>; REL="Alternate nofollow"; type="text/markdown; variant=GFM"',
    ],
    ["absolute", `<${OBJECT}>;rel=alternate;type=text/markdown`],
  ])("in the header, %s", async (_, link) => expect(await found({ link, md: "# x" })).toBe(true));

  it("in the HTML, with entities, when the header has none", async () => {
    const { asked, check } = site({
      link: '</x.json>; rel="alternate"; type="application/json"',
      html: '<head><link href="/o/1.md?a=1&amp;b=2" type="text/markdown" rel="alternate"></head>',
    });
    await check().catch(() => undefined);
    expect(asked[1]).toBe(`${OBJECT}?a=1&b=2`);
  });

  it.each([
    ["a comment", '<!-- <link rel="alternate" type="text/markdown" href="/o/1.md"> -->'],
    ["a script", '<script>"<link rel=alternate type=text/markdown href=/o/1.md>"</script>'],
    ["another type", '<link rel="alternate" type="application/rss+xml" href="/o/1.md">'],
    ["another rel", '<link rel="stylesheet" type="text/markdown" href="/o/1.md">'],
  ])("not in %s", async (_, html) => expect(await found({ link: null, html })).toBe(false));
});

describe("an object written to cause harm", () => {
  it("cannot make the reader visit more than the limit of pages", async () => {
    const text = "It is a small inn.";
    const facts = Array.from({ length: 12 }, (_, i) => fact("27 guest rooms", receipt(undefined, `${PAGE}/f${i}`)));
    const summary = Array.from({ length: 2 }, () => text).join(" ");
    const entries = [0, text.length + 1].map((start, n) => ({
      start,
      end: start + text.length,
      text,
      receipts: Array.from({ length: 8 }, (_, i) => receipt(undefined, `${PAGE}/s${n}-${i}`)),
    }));
    const { asked, check } = site({ md: await object({ facts, summary, receipts: { summary: entries } }) });
    const result = await check();
    expect(asked).toHaveLength(2 + MAX_SOURCE_PAGES);
    expect(passed(result)).toBe(false);
  });

  it("cannot hold the reader with unclosed link tags", async () => {
    const started = performance.now();
    expect(await site({ link: null, html: `${"<link ".repeat(330_000)}>` }).check()).toMatchObject({
      status: "no_link",
    });
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("meets lower limits when the caller sets them, and never higher ones", async () => {
    const facts = Array.from({ length: 4 }, (_, i) => fact("27 guest rooms", receipt(undefined, `${PAGE}/f${i}`)));
    const { asked, options } = site({ md: await object({ facts }) });
    const check = await checkPage(PAGE, { ...options, maxSourcePages: 2 });
    expect(asked).toHaveLength(2 + 2);
    expect(check.status === "checked" && check.claims.map((claim) => claim.verdict)).toEqual([
      "confirmed",
      "confirmed",
      "cannot_check",
      "cannot_check",
    ]);
    await expect(checkPage(PAGE, { ...options, maxReceipts: 3 })).rejects.toThrow("the limit is 3");
    const entry = { start: 0, end: 3, text: "Inn", receipts: [receipt()] };
    const many = { summary: Array.from({ length: MAX_RECEIPTS + 1 }, () => entry) };
    const big = site({ md: await object({ summary: "Inn", receipts: many }) });
    await expect(checkPage(PAGE, { ...big.options, maxReceipts: 1000 })).rejects.toThrow(`limit is ${MAX_RECEIPTS}`);
  });

  it("cannot ask for endless receipts", async () => {
    const entry = { start: 0, end: 3, text: "Inn", receipts: [receipt()] };
    const receipts = { summary: Array.from({ length: MAX_RECEIPTS + 1 }, () => entry) };
    await expect(site({ md: await object({ summary: "Inn", receipts }) }).check()).rejects.toThrow(/Too many receipts/);
  });

  it("cannot write control characters to the terminal", async () => {
    const check = await checked({
      md: await object({ title: "Inn\u001b[2J\u202e", facts: [fact("27\u001b[31m rooms")] }),
    });
    expect(report(check).replaceAll("\n", "")).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });
});

describe("the default fetch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("makes every request through options.fetch, when given", async () => {
    const host = "https://93.184.216.34";
    const md = await object({
      source_url: `${host}/rooms`,
      facts: [fact(undefined, receipt(undefined, `${host}/src`))],
    });
    const global = vi.fn();
    vi.stubGlobal("fetch", global);
    const fetch = vi.fn(async (input: unknown) => {
      if (input === `${host}/o/1.md`) return new Response(md, { headers: { "content-type": "text/markdown" } });
      return new Response(`<p>${TEXT}</p>`, { headers: { "content-type": "text/html", link: LINK } });
    });
    const check = await checkPage(`${host}/rooms`, { fetch: fetch as typeof globalThis.fetch });
    expect(check).toMatchObject({ status: "checked", claims: [{ verdict: "confirmed" }] });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${host}/rooms`, `${host}/o/1.md`, `${host}/src`]);
    expect(global).not.toHaveBeenCalled();
  });

  it.each(["http://inn.test/rooms", "https://localhost/rooms", "https://169.254.169.254/"])(
    "refuses %s",
    async (url) => {
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      await expect(checkPage(url)).rejects.toThrow();
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it("refuses an object link that leads to a private address", async () => {
    const fetch = vi.fn(
      async () =>
        new Response("<h1>x</h1>", {
          headers: {
            "content-type": "text/html",
            link: '<https://127.0.0.1/x.md>; rel="alternate"; type="text/markdown"',
          },
        })
    );
    vi.stubGlobal("fetch", fetch);
    await expect(checkPage("https://93.184.216.34/")).rejects.toThrow(/Blocked/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
