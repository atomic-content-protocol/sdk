import { describe, expect, it } from "vitest";
import { ACOFrontmatterSchema } from "./aco.schema.js";
import { FactSchema, ReceiptSchema, SummarySentenceReceiptsSchema } from "./receipt.schema.js";

const SOURCE = "The inn has 27 guest rooms. Breakfast is served at the Farmhouse.";
const QUOTE = "The inn has 27 guest rooms.";

const receipt = (over: Record<string, unknown> = {}) => ({
  quote: QUOTE,
  start: 0,
  end: QUOTE.length,
  url: "https://example.com/rooms",
  read_at: "2026-12-23T08:00:00Z",
  extractor: "acp-core/0.6.0",
  content_hash: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  ...over,
});

const MINIMAL = {
  id: "0193f5e6-c5f0-7000-8000-000000000001",
  acp_version: "0.2",
  object_type: "aco",
  source_type: "link",
  source_url: "https://example.com/rooms",
  created: "2026-12-23T08:00:00Z",
  author: { id: "user-1", name: "Test User" },
};

const SUMMARY = "The inn has 27 guest rooms.";

describe("ReceiptSchema", () => {
  it("accepts a receipt whose offsets span the quote", () => {
    expect(ReceiptSchema.safeParse(receipt()).success).toBe(true);
    expect(SOURCE.slice(0, QUOTE.length)).toBe(QUOTE);
  });

  it("rejects offsets that do not match the quote length", () => {
    const result = ReceiptSchema.safeParse(receipt({ end: QUOTE.length + 3 }));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["end"]);
  });

  it("rejects a malformed hash, an empty quote and an over-long quote", () => {
    expect(ReceiptSchema.safeParse(receipt({ content_hash: "md5:00" })).success).toBe(false);
    expect(ReceiptSchema.safeParse(receipt({ content_hash: "sha256:abc123" })).success).toBe(false);
    expect(ReceiptSchema.safeParse(receipt({ content_hash: `sha256:${"A".repeat(64)}` })).success).toBe(false);
    expect(ReceiptSchema.safeParse(receipt({ quote: "", start: 0, end: 0 })).success).toBe(false);
    const long = "x".repeat(601);
    expect(ReceiptSchema.safeParse(receipt({ quote: long, start: 0, end: 601 })).success).toBe(false);
  });

  it("needs url to be an absolute http(s) URL with no surrounding whitespace", () => {
    for (const url of ["http://example.com/a?b=1#c", "https://example.com", "HTTPS://Example.com/Rooms"]) {
      expect(ReceiptSchema.safeParse(receipt({ url })).success, url).toBe(true);
    }
    for (const url of [
      "",
      "example.com/rooms",
      "https:example.com",
      " https://example.com/rooms",
      "https://example.com/rooms\n",
      "javascript:alert(1)",
      "data:text/html,<p>x</p>",
      "mailto:someone@example.com",
      "ftp://example.com/file",
    ]) {
      expect(ReceiptSchema.safeParse(receipt({ url })).success, JSON.stringify(url)).toBe(false);
    }
  });

  it("needs read_at to be an ISO 8601 date and time with Z or an hh:mm offset", () => {
    for (const read_at of [
      "2026-12-23T08:00:00Z",
      "2026-12-23T08:00:00.123Z",
      "2026-12-23T10:00:00+02:00",
      new Date(0).toISOString(),
    ]) {
      expect(ReceiptSchema.safeParse(receipt({ read_at })).success, read_at).toBe(true);
    }
    for (const read_at of [
      "",
      "1",
      "yesterday",
      "2026-12-23",
      "2026-12-23T08:00:00",
      "2026-12-23T08:00:00+0200",
      "Dec 23 2026",
    ]) {
      expect(ReceiptSchema.safeParse(receipt({ read_at })).success, read_at).toBe(false);
    }
  });

  it("keeps unknown keys (forward compatibility)", () => {
    const parsed = ReceiptSchema.parse(receipt({ signature: "later" }));
    expect(parsed).toMatchObject({ signature: "later" });
  });
});

describe("SummarySentenceReceiptsSchema", () => {
  it("needs at least one and at most eight receipts", () => {
    const base = { start: 0, end: SUMMARY.length, text: SUMMARY };
    expect(SummarySentenceReceiptsSchema.safeParse({ ...base, receipts: [] }).success).toBe(false);
    expect(SummarySentenceReceiptsSchema.safeParse({ ...base, receipts: [receipt()] }).success).toBe(true);
    const nine = Array.from({ length: 9 }, () => receipt());
    expect(SummarySentenceReceiptsSchema.safeParse({ ...base, receipts: nine }).success).toBe(false);
  });

  it("rejects offsets that do not match the sentence length", () => {
    const result = SummarySentenceReceiptsSchema.safeParse({
      start: 0,
      end: SUMMARY.length - 1,
      text: SUMMARY,
      receipts: [receipt()],
    });
    expect(result.success).toBe(false);
  });
});

describe("ACOFrontmatterSchema with receipts and facts", () => {
  const withReceipts = {
    ...MINIMAL,
    summary: SUMMARY,
    receipts: { summary: [{ start: 0, end: SUMMARY.length, text: SUMMARY, receipts: [receipt()] }] },
    facts: [{ type: "capacity", value: "27 guest rooms", receipt: receipt() }],
    receipts_version: 1,
  };

  it("accepts a well-formed ACO with receipts, facts and a version", () => {
    expect(ACOFrontmatterSchema.safeParse(withReceipts).success).toBe(true);
  });

  it("still accepts an ACO with none of them", () => {
    expect(ACOFrontmatterSchema.safeParse(MINIMAL).success).toBe(true);
  });

  it("reports the path of a malformed receipt", () => {
    const bad = structuredClone(withReceipts);
    bad.receipts.summary[0]!.receipts[0]!.content_hash = "nope";
    const result = ACOFrontmatterSchema.safeParse(bad);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["receipts", "summary", 0, "receipts", 0, "content_hash"]);
  });

  it("is strict about the new keys: an unrelated value under receipts or facts is invalid", () => {
    expect(ACOFrontmatterSchema.safeParse({ ...MINIMAL, receipts: "see attachment" }).success).toBe(false);
    expect(ACOFrontmatterSchema.safeParse({ ...MINIMAL, facts: { price: 10 } }).success).toBe(false);
    expect(ACOFrontmatterSchema.safeParse({ ...MINIMAL, receipts_version: 0 }).success).toBe(false);
  });

  it("allows at most 12 facts", () => {
    const fact = FactSchema.parse({ type: "capacity", value: "27 guest rooms", receipt: receipt() });
    const thirteen = Array.from({ length: 13 }, () => fact);
    expect(ACOFrontmatterSchema.safeParse({ ...MINIMAL, facts: thirteen }).success).toBe(false);
  });

  it("keeps receipts for fields this version does not define", () => {
    const parsed = ACOFrontmatterSchema.parse({ ...withReceipts, receipts: { ...withReceipts.receipts, title: [] } });
    expect(parsed.receipts).toHaveProperty("title");
  });
});
