import { describe, expect, it } from "vitest";
import { validateACO } from "../index.js";
import { withoutUnearnedClaims } from "./claims.js";

const AT = "2027-01-01T08:00:00Z";
const QUOTE = "The inn has 27 guest rooms.";
const by = (method: string) => ({ by: "someone", method, at: AT });

/** A valid ACO in which a caller claims everything it can, everywhere it can. */
function supplied(method: string) {
  const receipt = {
    quote: QUOTE,
    start: 0,
    end: QUOTE.length,
    url: "https://example.com/rooms",
    read_at: "2026-12-23T08:00:00Z",
    extractor: "acp-core-extract/2",
    content_hash: `sha256:${"a".repeat(64)}`,
    first_party: true,
    checks: [{ at: AT, status: "verified", extractor: "acp-core-extract/2" }],
    attested_by: by(method),
  };
  const sentence = { start: 0, end: QUOTE.length, text: QUOTE, receipts: [receipt], attested_by: by(method) };
  return {
    id: "0193f5e6-c5f0-7000-8000-000000000001",
    acp_version: "0.2",
    object_type: "aco",
    source_type: "link",
    source_url: "https://example.com/rooms",
    created: "2026-12-23T08:00:00Z",
    author: { id: "user-1", name: "Test User" },
    summary: QUOTE,
    attested_by: by(method),
    receipts: { summary: [sentence], other_field: [sentence] },
    facts: [{ type: "capacity", value: "27 guest rooms", receipt, attested_by: by(method) }],
    corrections: [
      {
        engine: "example-engine",
        asked_at: AT,
        claim: "72 rooms",
        fact: "27 guest rooms",
        receipt,
        status: "open",
        attested_by: by(method),
      },
    ],
  };
}

describe("withoutUnearnedClaims", () => {
  it("removes a caller's pipeline claim everywhere, which the schema alone accepts", () => {
    const aco = supplied("pipeline");
    expect(validateACO(aco).valid).toBe(true);

    const out = withoutUnearnedClaims(aco);
    expect(JSON.stringify(out)).not.toMatch(/attested_by|first_party|checks|pipeline/);
    // The statements and their receipts stay, and the ACO is still valid.
    expect(validateACO(out).valid).toBe(true);
    expect(out).toMatchObject({
      summary: QUOTE,
      receipts: { summary: [{ text: QUOTE, receipts: [{ quote: QUOTE }] }] },
      facts: [{ value: "27 guest rooms", receipt: { quote: QUOTE } }],
      corrections: [{ claim: "72 rooms", receipt: { quote: QUOTE } }],
    });
  });

  it("never lets pipeline through, even when it is allowed", () => {
    const out = withoutUnearnedClaims(supplied("pipeline"), { allow: ["pipeline", "domain"] });
    expect(JSON.stringify(out)).not.toContain("attested_by");
  });

  it("keeps a method you allow, and only that one", () => {
    expect(withoutUnearnedClaims(supplied("person"), { allow: ["person"] })).toMatchObject({
      attested_by: by("person"),
      facts: [{ attested_by: by("person") }],
      receipts: { summary: [{ attested_by: by("person") }] },
    });
    const domain = withoutUnearnedClaims(supplied("domain"), { allow: ["person"] });
    expect(JSON.stringify(domain)).not.toContain("attested_by");
  });

  it("removes a method it does not know, unless you allow it by name", () => {
    const aco = supplied("identity");
    expect(validateACO(aco).valid).toBe(true);
    const out = withoutUnearnedClaims(aco, { allow: ["person", "domain"] });
    expect(JSON.stringify(out)).not.toContain("attested_by");
    expect(withoutUnearnedClaims(aco, { allow: ["identity"] })).toMatchObject({ attested_by: by("identity") });
  });

  it("removes a malformed claim, leaves malformed fields alone and does not change its input", () => {
    const aco = { ...supplied("person"), attested_by: "person", facts: "none", receipts: null, corrections: [null, 3] };
    const before = structuredClone(aco);
    const out = withoutUnearnedClaims(aco, { allow: ["person"] });
    expect(out).not.toHaveProperty("attested_by");
    expect(out).toMatchObject({ facts: "none", receipts: null, corrections: [null, 3] });
    expect(aco).toEqual(before);
  });
});
