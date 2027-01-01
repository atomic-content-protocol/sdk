import { describe, expect, it } from "vitest";
import { ACOFrontmatterSchema } from "./aco.schema.js";
import { CorrectionSchema, FactSchema, ReceiptSchema, SummarySentenceReceiptsSchema } from "./receipt.schema.js";
import { ATTESTATION_METHODS, AttestationSchema, ReceiptRecheckSchema } from "./trust.schema.js";

const AT = "2027-01-01T08:00:00Z";
const QUOTE = "The inn has 27 guest rooms.";
const RECEIPT = {
  quote: QUOTE,
  start: 0,
  end: QUOTE.length,
  url: "https://example.com/rooms",
  read_at: "2026-12-23T08:00:00Z",
  extractor: "acp-core-extract/2",
  content_hash: `sha256:${"a".repeat(64)}`,
};
const PERSON = { by: "Test User", method: "person", at: AT };
const CORRECTION = {
  engine: "example-engine",
  asked_at: AT,
  claim: "The inn has 72 guest rooms.",
  fact: "27 guest rooms",
  receipt: RECEIPT,
  status: "open",
};
const ACO = {
  id: "0193f5e6-c5f0-7000-8000-000000000001",
  acp_version: "0.2",
  object_type: "aco",
  source_type: "link",
  source_url: "https://example.com/rooms",
  created: "2026-12-23T08:00:00Z",
  author: { id: "user-1", name: "Test User" },
};

describe("AttestationSchema", () => {
  it("accepts the known methods and, as an open set, any other non-empty one", () => {
    for (const method of [...ATTESTATION_METHODS, "identity"]) {
      expect(AttestationSchema.safeParse({ ...PERSON, method }).success, method).toBe(true);
    }
    expect(AttestationSchema.safeParse({ ...PERSON, method: "" }).success).toBe(false);
  });

  it("needs a name and a date-time with a timezone", () => {
    expect(AttestationSchema.safeParse({ ...PERSON, by: "" }).success).toBe(false);
    expect(AttestationSchema.safeParse({ ...PERSON, at: "2027-01-01" }).success).toBe(false);
  });
});

describe("trust fields on statements and receipts", () => {
  it("checks attested_by on a fact, a summary sentence and the ACO", () => {
    const parse = (attested_by: unknown) => [
      FactSchema.safeParse({ type: "capacity", value: "27 guest rooms", receipt: RECEIPT, attested_by }).success,
      SummarySentenceReceiptsSchema.safeParse({
        start: 0,
        end: QUOTE.length,
        text: QUOTE,
        receipts: [RECEIPT],
        attested_by,
      }).success,
      ACOFrontmatterSchema.safeParse({ ...ACO, attested_by }).success,
    ];
    expect(parse(undefined)).toEqual([true, true, true]);
    expect(parse(PERSON)).toEqual([true, true, true]);
    expect(parse({ ...PERSON, method: "identity" })).toEqual([true, true, true]);
    expect(parse({ ...PERSON, method: 1 })).toEqual([false, false, false]);
  });

  it("takes first_party as a boolean only", () => {
    expect(ReceiptSchema.safeParse({ ...RECEIPT, first_party: true }).success).toBe(true);
    expect(ReceiptSchema.safeParse({ ...RECEIPT, first_party: "yes" }).success).toBe(false);
  });

  it("takes checks with a recheck status; only cannot_check may leave out the extractor", () => {
    const extractor = "acp-core-extract/2";
    for (const status of ["verified", "still_stated", "gone", "cannot_check"]) {
      expect(ReceiptSchema.safeParse({ ...RECEIPT, checks: [{ at: AT, status, extractor }] }).success, status).toBe(
        true
      );
    }
    expect(ReceiptRecheckSchema.safeParse({ at: AT, status: "cannot_check" }).success).toBe(true);
    expect(ReceiptRecheckSchema.safeParse({ at: AT, status: "gone" }).success).toBe(false);
    expect(ReceiptSchema.safeParse({ ...RECEIPT, checks: [{ at: AT, status: "ok", extractor }] }).success).toBe(false);
  });
});

describe("CorrectionSchema", () => {
  it("accepts a correction, alone and on an ACO", () => {
    for (const status of ["open", "corrected", "withdrawn"]) {
      expect(CorrectionSchema.safeParse({ ...CORRECTION, status }).success, status).toBe(true);
    }
    expect(ACOFrontmatterSchema.safeParse({ ...ACO, corrections: [CORRECTION] }).success).toBe(true);
  });

  it("needs every field, a known status and a valid receipt", () => {
    for (const field of Object.keys(CORRECTION)) {
      expect(CorrectionSchema.safeParse({ ...CORRECTION, [field]: undefined }).success, field).toBe(false);
    }
    expect(CorrectionSchema.safeParse({ ...CORRECTION, status: "fixed" }).success).toBe(false);
    expect(CorrectionSchema.safeParse({ ...CORRECTION, receipt: { ...RECEIPT, end: 3 } }).success).toBe(false);
  });
});
