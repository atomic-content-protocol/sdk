import { describe, expect, expectTypeOf, it, vi } from "vitest";
import type { Receipt } from "../schema/receipt.schema.js";
import type { RecheckStatus } from "../schema/recheck.schema.js";
import { FetchError } from "./errors.js";
import { extractPageFromHtml, type FetchedPage } from "./fetch-url.js";
import { indexSource, receiptFor } from "./receipts.js";
import { type RecheckResult, recheckAgainstText, recheckReceipt, recheckReceipts } from "./recheck.js";
import { EXTRACTOR_VERSION, FALLBACK_EXTRACTOR_VERSION } from "./version.js";

const URL_A = "https://example.com/rooms";
const URL_B = "https://example.com/dining";
const QUOTE = "The lodge has 27 guest rooms and four cottages";
const PAGE = [
  "Harbor Lodge",
  `${QUOTE}, all within a short walk of the village green.`,
  "Breakfast is served every morning at the Farmhouse from 7:30 to 10:00, and it is included in every stay.",
  "The owner’s guide covers the 16 miles of walking trails, the stables and the lake.",
  "Pets are welcome in the cottages for a fee of $40 per night, paid at the front desk on arrival.",
  "The front desk is open all day, and the porch faces the water, so most guests start the morning outside.",
].join("\n");
const MOVED = `New this season: the boathouse is open.\n${PAGE}`;
const REMOVED = PAGE.replace("27 guest rooms", "31 guest rooms");
const BLOCK_PAGE = "Just a moment... Checking your browser before you continue.";

function made(quote = QUOTE, overrides: Partial<Receipt> = {}): Receipt {
  const receipt = receiptFor(quote, { text: PAGE, url: URL_A, readAt: "2026-12-23T08:00:00Z" });
  if (!receipt) throw new Error("fixture quote must snap");
  return { ...receipt, ...overrides };
}

const now = (text: string, extractor = EXTRACTOR_VERSION) => ({ text, extractor });
const page = (text: string, rest: Partial<FetchedPage> = {}): FetchedPage => ({ text, url: URL_A, ...rest });

it("has exactly the statuses of RecheckStatusSchema", () => {
  expectTypeOf<RecheckResult["status"]>().toEqualTypeOf<RecheckStatus>();
});

describe("recheckAgainstText", () => {
  it("verified: same extractor, same text, quote at its offsets", () => {
    const r = made();
    const expected = { status: "verified", start: r.start, end: r.end };
    expect(recheckAgainstText(r, now(PAGE))).toEqual(expected);
    expect(recheckAgainstText(r, { text: indexSource(PAGE), extractor: EXTRACTOR_VERSION })).toEqual(expected);
  });

  it("still_stated: the page changed and the quote is kept, with its new offsets", () => {
    const result = recheckAgainstText(made(), now(MOVED));
    if (result.status !== "still_stated") throw new Error(`got ${result.status}`);
    expect(result.start).toBe(MOVED.indexOf(QUOTE));
    expect(MOVED.slice(result.start, result.end)).toBe(QUOTE);
  });

  it("keeps the old offsets when the quote is still there and also appears earlier", () => {
    const r = made("Breakfast is served every morning");
    const lead = "Breakfast is served every morning";
    const text = `${lead}${PAGE.slice(lead.length)}`;
    expect(recheckAgainstText(r, now(text))).toEqual({ status: "still_stated", start: r.start, end: r.end });
  });

  it("gone: the page was read and the quote is not on it, even when one number differs", () => {
    expect(recheckAgainstText(made(), now(REMOVED))).toEqual({ status: "gone" });
  });

  it("gone when the page is now shorter than the receipt's offsets", () => {
    const r = made("most guests start the morning outside");
    const text = PAGE.slice(0, 410);
    expect(r.end).toBeGreaterThan(text.length);
    expect(recheckAgainstText(r, now(text))).toEqual({ status: "gone" });
  });

  it("does not find a quote inside a longer number", () => {
    const start = made("40 per night, paid at the front desk");
    expect(start.quote.startsWith("40")).toBe(true);
    expect(recheckAgainstText(start, now(PAGE.replace("$40", "$140")))).toEqual({ status: "gone" });
    const end = made("for a fee of $40");
    expect(recheckAgainstText(end, now(PAGE.replace("$40", "$400")))).toEqual({ status: "gone" });
    // A whole match later on the page still counts.
    const both = `${PAGE.replace("$40", "$400")}\nDogs stay for a fee of $40.`;
    expect(recheckAgainstText(end, now(both)).status).toBe("still_stated");
  });

  it("does not find a quote inside a number with separators, at either end", () => {
    const text = (line: string) => `${PAGE}\n${line}`;
    const status = (quote: string, before: string, after: string) => {
      const source = { text: text(before), url: URL_A, readAt: "2026-12-23T08:00:00Z" };
      const r = receiptFor(quote, source);
      expect(r?.quote).toBe(quote);
      return recheckAgainstText(r as Receipt, now(text(after))).status;
    };
    const rooms = "140 rooms in the hotel";
    for (const n of ["1,140", "1.140", "1'140", "1’140"]) {
      expect(status(rooms, `Now ${rooms}.`, `There are now ${n} rooms in the hotel.`)).toBe("gone");
    }
    expect(status("5 miles of trails", "Over 5 miles of trails.", "Just over 2.5 miles of trails.")).toBe("gone");
    const fee = "The boat fee is $40";
    for (const n of ["40.50", "40,000"]) expect(status(fee, `${fee}.`, `Note. The boat fee is $${n}.`)).toBe("gone");
    // Ordinary punctuation next to a number is not part of it.
    for (const tail of [".", ". Book ahead.", ", 7 days a week."]) {
      expect(status(fee, `${fee}!`, `Note. ${fee}${tail}`)).toBe("still_stated");
    }
    expect(status("40 rooms with a view", "All 40 rooms with a view.", "Floor 3, 40 rooms with a view.")).toBe(
      "still_stated"
    );
  });

  it("a page read only in part: a missing quote is cannot_check, a found one still counts", () => {
    const cut = (text: string, extractor?: string) => ({ ...now(text, extractor), truncated: true });
    const unknown = { status: "cannot_check", reason: "truncated" };
    expect(recheckAgainstText(made(), cut(REMOVED))).toEqual(unknown);
    expect(recheckAgainstText(made(), cut(REMOVED, "other/1"))).toEqual(unknown);
    expect(recheckAgainstText(made(), cut(MOVED)).status).toBe("still_stated");
    expect(recheckAgainstText(made(), cut(PAGE)).status).toBe("verified");
  });

  it("another extractor: never verified, and never gone", () => {
    const r = made(QUOTE, { extractor: "acp-core-extract/1" });
    expect(recheckAgainstText(r, now(PAGE))).toEqual({ status: "still_stated", start: r.start, end: r.end });
    expect(recheckAgainstText(r, now(REMOVED))).toMatchObject({ status: "cannot_check", reason: "extractor_changed" });
  });

  describe("receipts from before acp-core-extract/3, with a space at every tag (LAB-1903)", () => {
    const REST = PAGE.slice(PAGE.indexOf("Breakfast"));
    const LINE = "Porto, known as Oporto (founded 1123), has 1.3 million people [3] and costs $140 2 nights.";
    const SPACED = "Porto , known as Oporto ( founded 1123 ), has 1.3 million people [3] and costs $140 2 nights .";
    const old = (quote: string, extractor = "acp-core-extract/2") =>
      made(QUOTE, { quote, end: made().start + quote.length, extractor });

    it.each(["acp-core-extract/1", "acp-core-extract/2", "acp-core-extract/2+fallback"])(
      "%s: still_stated",
      (extractor) => {
        const text = `${LINE}\n${REST}`;
        const result = recheckAgainstText(old(SPACED, extractor), now(text));
        expect(result).toEqual({ status: "still_stated", start: 0, end: LINE.length });
      }
    );

    it("a changed word or number is not found", () => {
      for (const changed of [
        LINE.replace("1.3", "1.4"),
        LINE.replace("known", "called"),
        LINE.replace("$140 2", "$1402"),
      ]) {
        expect(recheckAgainstText(old(SPACED), now(`${changed}\n${REST}`))).toMatchObject({
          reason: "extractor_changed",
        });
      }
    });

    it("a match that cuts a number in half does not count", () => {
      expect(recheckAgainstText(old("40 , per night"), now(`From $140, per night.\n${REST}`)).status).toBe(
        "cannot_check"
      );
    });

    it("any other extractor's quote must match exactly", () => {
      const text = now(`${LINE}\n${REST}`);
      expect(recheckAgainstText(old(SPACED, EXTRACTOR_VERSION), text)).toEqual({ status: "gone" });
      expect(recheckAgainstText(old(SPACED, "other/2"), text).status).toBe("cannot_check");
    });

    it("stays fast on a quote with runs of spaces, which backtracked exponentially", () => {
      const started = performance.now();
      recheckAgainstText(old(`${`a${" ".repeat(30)}`.repeat(15)}b`), now("a ".repeat(3000)));
      expect(performance.now() - started).toBeLessThan(2000);
    });

    it("stays fast on a repetitive page", () => {
      const started = performance.now();
      recheckAgainstText(old("a ".repeat(400).trim()), now(`${"a".repeat(399)}b `.repeat(250)));
      expect(performance.now() - started).toBeLessThan(2000);
    });
  });

  it("too thin to judge: cannot_check, even when the quote is in it", () => {
    for (const text of ["", BLOCK_PAGE, QUOTE]) {
      expect(recheckAgainstText(made(), now(text))).toEqual({ status: "cannot_check", reason: "blocked_or_thin" });
    }
    const repeated = "Harbor Lodge ".repeat(60);
    expect(recheckAgainstText(made(), { ...now(repeated), title: "Harbor Lodge" })).toMatchObject({
      reason: "blocked_or_thin",
    });
  });

  it("malformed receipts are cannot_check", () => {
    for (const bad of [made(QUOTE, { quote: "" }), made(QUOTE, { end: 5 }), null as unknown as Receipt]) {
      expect(recheckAgainstText(bad, now(PAGE))).toMatchObject({ status: "cannot_check", reason: "malformed" });
    }
  });
});

describe("recheckReceipts", () => {
  it("reads each distinct URL once and answers in input order", async () => {
    const fetchPage = vi.fn(async (url: string) => {
      if (url === URL_A) await new Promise((resolve) => setTimeout(resolve, 5));
      return page(url === URL_A ? PAGE : REMOVED);
    });
    const receipts = [made(), made(QUOTE, { url: URL_B }), made("the stables and the lake"), made(QUOTE, { end: 1 })];
    const results = await recheckReceipts(receipts, { fetchPage });
    expect(results.map((r) => r.status)).toEqual(["verified", "gone", "verified", "cannot_check"]);
    expect(fetchPage.mock.calls.map(([url]) => url)).toEqual([URL_A, URL_B]);
  });

  it("reads no more pages at once than `concurrency`", async () => {
    let open = 0;
    let most = 0;
    const fetchPage = async () => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 2));
      open--;
      return page(PAGE);
    };
    const receipts = Array.from({ length: 7 }, (_, i) => made(QUOTE, { url: `https://example.com/${i}` }));
    const results = await recheckReceipts(receipts, { fetchPage, concurrency: 2 });
    expect(results.every((r) => r.status === "verified")).toBe(true);
    expect(most).toBe(2);
    await expect(recheckReceipts(receipts, { fetchPage, concurrency: 0 })).rejects.toThrow(RangeError);
  });

  it("a failed page gives cannot_check for its receipts only", async () => {
    const fetchPage = async (url: string) => {
      if (url === URL_B) throw new FetchError("HTTP 404 fetching it", true, "HTTP_404");
      return page(PAGE);
    };
    const bad = made(QUOTE, { url: URL_B, end: 1 });
    expect(await recheckReceipts([made(QUOTE, { url: URL_B }), made(), bad], { fetchPage })).toEqual([
      { status: "cannot_check", reason: "fetch_failed", detail: "HTTP 404 fetching it" },
      expect.objectContaining({ status: "verified" }),
      { status: "cannot_check", reason: "malformed" },
    ]);
  });

  it("does not fetch malformed receipts", async () => {
    const fetchPage = vi.fn(async () => page(PAGE));
    const bad = [made(QUOTE, { url: "not a url" }), null as unknown as Receipt];
    expect((await recheckReceipts(bad, { fetchPage })).map((r) => r.status)).toEqual(["cannot_check", "cannot_check"]);
    expect(fetchPage).not.toHaveBeenCalled();
    expect(await recheckReceipts([], { fetchPage })).toEqual([]);
  });
});

describe("recheckReceipt", () => {
  it("a block page is cannot_check", async () => {
    const result = await recheckReceipt(made(), { fetchPage: async () => page(BLOCK_PAGE) });
    expect(result).toEqual({ status: "cannot_check", reason: "blocked_or_thin" });
  });

  it("compares the extractor that matches how the page was read", async () => {
    const browser = async () => page(PAGE, { fetchedWith: "fallback" });
    expect((await recheckReceipt(made(), { fetchPage: browser })).status).toBe("still_stated");
    const fromBrowser = made(QUOTE, { extractor: FALLBACK_EXTRACTOR_VERSION });
    expect((await recheckReceipt(fromBrowser, { fetchPage: browser })).status).toBe("verified");
    expect((await recheckReceipt(fromBrowser, { fetchPage: async () => page(PAGE) })).status).toBe("still_stated");
  });

  it("a quote past the cut is cannot_check, and gone only when the whole page was read", async () => {
    const html = `<p>${"Filler words. ".repeat(100)}</p><p>${QUOTE}</p>`;
    const read = (maxChars: number, body = html) => ({
      fetchPage: async (url: string) => extractPageFromHtml(body, url, { maxChars }),
    });
    expect(await recheckReceipt(made(), read(1_000))).toEqual({ status: "cannot_check", reason: "truncated" });
    expect((await recheckReceipt(made(), read(10_000))).status).toBe("still_stated");
    expect(await recheckReceipt(made(), read(10_000, html.replace(QUOTE, "")))).toEqual({ status: "gone" });
  });

  it("uses fetchPageForUrl by default, so its guard applies", async () => {
    const result = await recheckReceipt(made(QUOTE, { url: "https://127.0.0.1/rooms" }));
    expect(result).toMatchObject({ status: "cannot_check", reason: "fetch_failed" });
  });
});
