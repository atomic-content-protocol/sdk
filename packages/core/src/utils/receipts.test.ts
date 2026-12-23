import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ReceiptSchema } from "../schema/receipt.schema.js";
import { computeContentHash, normalizeBody } from "./hash.js";
import { indexSource, isStatedIn, receiptFor, snapQuote, verifyReceipt } from "./receipts.js";
import { CORE_VERSION, EXTRACTOR_VERSION, FALLBACK_EXTRACTOR_VERSION } from "./version.js";

const PAGE = [
  "Harbor Lodge",
  "",
  "The lodge has 27 guest rooms and four cottages, all within a short walk of the village green.",
  "Breakfast is served every morning at the Farmhouse from 7:30 to 10:00, and it is included in every stay.",
  "The owner’s guide covers the 16 miles of walking trails, the stables and the lake.",
  "Pets are welcome in the cottages for a fee of $40 per night.",
].join("\n");

const snapped = (quote: string, source = PAGE, options = {}) => snapQuote(quote, source, options);

describe("snapQuote", () => {
  it("returns the source's own text and offsets for an exact quote", () => {
    const s = snapped("The lodge has 27 guest rooms and four cottages");
    expect(s?.quote).toBe("The lodge has 27 guest rooms and four cottages");
    expect(normalizeBody(PAGE).slice(s?.start, s?.end)).toBe(s?.quote);
    expect(s?.score).toBe(1);
  });

  it("returns the source's casing and punctuation, not the model's copy", () => {
    const s = snapped("the owner's guide covers the 16 miles of walking trails");
    expect(s?.quote).toBe("The owner’s guide covers the 16 miles of walking trails");
  });

  it("snaps a long quote with one dropped word to the full source passage", () => {
    const model = "Breakfast is served every morning at the Farmhouse from 7:30 to 10:00, and it is included in stay";
    const s = snapped(model);
    expect(s).not.toBeNull();
    expect(s?.quote.startsWith("Breakfast is served every morning")).toBe(true);
    expect(s?.quote).toContain("included in every stay");
    expect(normalizeBody(PAGE).slice(s?.start, s?.end)).toBe(s?.quote);
  });

  it("uses 3-grams for a short quote", () => {
    expect(snapped("four cottages, all")?.quote).toBe("four cottages, all");
  });

  it("rejects a quote that is not on the page", () => {
    expect(snapped("The lodge has a rooftop pool and a spa with twelve treatment rooms")).toBeNull();
  });

  it("rejects a quote under three words", () => {
    expect(snapped("guest rooms")).toBeNull();
  });

  it("rejects a quote that is only the page title", () => {
    const page = "Harbor Lodge Guest Rooms\nHarbor Lodge Guest Rooms has 27 rooms by the water.";
    expect(snapQuote("Harbor Lodge Guest Rooms", page, { title: "Harbor Lodge Guest Rooms" })).toBeNull();
    expect(
      snapQuote("Harbor Lodge Guest Rooms has 27 rooms", page, { title: "Harbor Lodge Guest Rooms" })
    ).not.toBeNull();
  });

  it("does not decode entities again: text is already decoded once by fetch", () => {
    const page = "Write &amp; for an ampersand in HTML markup, never a bare one.";
    expect(snapQuote("Write &amp; for an ampersand", page)?.quote).toBe("Write &amp; for an ampersand");
  });

  it("picks the first place when a passage repeats", () => {
    const page = "Open daily from nine to five. Closed on Mondays. Open daily from nine to five.";
    expect(snapQuote("Open daily from nine to five", page)?.start).toBe(0);
  });

  it("reuses a prepared index", () => {
    const index = indexSource(PAGE);
    expect(snapQuote("Pets are welcome in the cottages", index)?.quote).toBe("Pets are welcome in the cottages");
  });
});

describe("offsets follow the content_hash normalisation", () => {
  it("refers to NFC text with LF line endings, trimmed", () => {
    const decomposed = "  Cafe\u0301 au lait is served at the cafe\u0301 by the door.\r\nOpen late.  ";
    const receipt = receiptFor("Café au lait is served at the café", {
      text: decomposed,
      url: "https://example.com",
      readAt: "2026-12-23T08:00:00Z",
    });
    expect(receipt).not.toBeNull();
    expect(receipt?.quote).toBe("Café au lait is served at the café");
    expect(receipt?.content_hash).toBe(computeContentHash(decomposed));
    expect(receipt && verifyReceipt(receipt, decomposed)).toEqual({ ok: true });
  });
});

describe("receiptFor and verifyReceipt", () => {
  const source = { text: PAGE, url: "https://example.com/lodge", readAt: "2026-12-23T08:00:00Z" };

  it("builds a receipt the schema accepts, stamped with the extractor version", () => {
    const receipt = receiptFor("Pets are welcome in the cottages for a fee of $40 per night", source);
    expect(receipt).not.toBeNull();
    expect(ReceiptSchema.safeParse(receipt).success).toBe(true);
    expect(receipt?.extractor).toBe(EXTRACTOR_VERSION);
    expect(receipt && verifyReceipt(receipt, PAGE)).toEqual({ ok: true });
  });

  it("returns null when the quote does not snap", () => {
    expect(receiptFor("A heated indoor pool open all year round to guests", source)).toBeNull();
  });

  it("returns null for a url or read time readers would drop", () => {
    const quote = "Pets are welcome in the cottages for a fee of $40 per night";
    expect(receiptFor(quote, { ...source, url: "example.com/lodge" })).toBeNull();
    expect(receiptFor(quote, { ...source, url: " https://example.com/lodge" })).toBeNull();
    expect(receiptFor(quote, { ...source, readAt: "2026-12-23" })).toBeNull();
    expect(receiptFor(quote, { ...source, readAt: new Date("2026-12-23T08:00:00Z").toISOString() })).not.toBeNull();
  });

  it("fails when the source text changed", () => {
    const receipt = receiptFor("The lodge has 27 guest rooms", source);
    expect(receipt && verifyReceipt(receipt, PAGE.replace("27", "28"))).toEqual({ ok: false, reason: "hash_mismatch" });
  });

  it("fails when the offsets do not hold the quote", () => {
    const receipt = receiptFor("The lodge has 27 guest rooms", source);
    expect(receipt && verifyReceipt({ ...receipt, start: receipt.start + 1, end: receipt.end + 1 }, PAGE)).toEqual({
      ok: false,
      reason: "quote_mismatch",
    });
  });
});

describe("versions", () => {
  it("CORE_VERSION follows the package version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
    expect(CORE_VERSION).toBe(pkg.version);
  });

  it("EXTRACTOR_VERSION is its own counter, and fallback text is marked", () => {
    expect(EXTRACTOR_VERSION).toMatch(/^acp-core-extract\/\d+$/);
    expect(FALLBACK_EXTRACTOR_VERSION).toBe(`${EXTRACTOR_VERSION}+fallback`);
  });
});

describe("review fixes", () => {
  const source = { text: PAGE, url: "https://example.com/lodge", readAt: "2026-12-23T08:00:00Z" };

  it("verifyReceipt rejects malformed receipts before anything else", () => {
    const good = receiptFor("The lodge has 27 guest rooms", source);
    expect(good).not.toBeNull();
    if (!good) return;
    for (const bad of [
      { ...good, quote: "", start: 0, end: 0 },
      { ...good, start: -5, end: -5 + good.quote.length },
      { ...good, start: 0.5 },
      { ...good, start: PAGE.length, end: PAGE.length + good.quote.length },
      { ...good, end: good.end + 1 },
    ]) {
      expect(verifyReceipt(bad, PAGE)).toEqual({ ok: false, reason: "malformed" });
    }
  });

  it("verifyReceipt accepts a prepared index and uses its hash", () => {
    const index = indexSource(PAGE);
    expect(index.contentHash).toBe(computeContentHash(PAGE));
    const r = receiptFor("Pets are welcome in the cottages", { ...source, text: index });
    expect(r?.content_hash).toBe(index.contentHash);
    expect(r && verifyReceipt(r, index)).toEqual({ ok: true });
  });

  it("receiptFor returns null for a passage longer than a receipt may be", () => {
    const long = Array.from({ length: 140 }, (_, i) => `word${i}`).join(" ");
    const page = `${long}. The end.`;
    expect(snapQuote(long, page)).not.toBeNull();
    expect(receiptFor(long, { ...source, text: page })).toBeNull();
  });

  it("receiptFor returns null when the receipt would fail the schema", () => {
    expect(receiptFor("The lodge has 27 guest rooms", { ...source, url: "" })).toBeNull();
  });

  it("receiptFor stamps a caller's extractor", () => {
    const r = receiptFor("The lodge has 27 guest rooms", { ...source, extractor: FALLBACK_EXTRACTOR_VERSION });
    expect(r?.extractor).toBe(FALLBACK_EXTRACTOR_VERSION);
  });

  it("a wrong number can still snap, and isStatedIn catches it", () => {
    const model =
      "The lodge has 72 guest rooms and four cottages, all within a short walk of the village green. Breakfast is served every morning at the Farmhouse from 7:30 to 10:00";
    const s = snapQuote(model, PAGE);
    expect(s?.quote).toContain("27 guest rooms");
    expect(isStatedIn("72 guest rooms", s?.quote ?? "")).toBe(false);
    expect(isStatedIn("27 guest rooms", s?.quote ?? "")).toBe(true);
    expect(isStatedIn("", s?.quote ?? "")).toBe(false);
  });

  it("rejects a quote that snaps onto the title line alone", () => {
    const title = "Harbor Lodge Rooms Cottages And Village Walks Guide For Families Today";
    const page = `${title}\nThe lodge has 27 guest rooms and four cottages by the green.`;
    expect(snapQuote(`${title} now`, page, { title })).toBeNull();
  });

  it("keeps combining marks inside words (Devanagari)", () => {
    const page = "यह शहर बहुत सुंदर है और यहाँ के लोग मिलनसार हैं।";
    expect(snapQuote("यह शहर बहुत सुंदर है", page)?.quote).toBe("यह शहर बहुत सुंदर है");
  });

  it("validates its options", () => {
    expect(() => snapQuote("The lodge has 27 guest rooms", PAGE, { threshold: 0 })).toThrow(RangeError);
    expect(() => snapQuote("The lodge has 27 guest rooms", PAGE, { threshold: 1.5 })).toThrow(RangeError);
    expect(snapQuote("guest rooms", PAGE, { minWords: 1 })).toBeNull();
  });
});
