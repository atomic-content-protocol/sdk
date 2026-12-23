import { describe, expect, it } from "vitest";
import { createACO, validateACO } from "./index.js";

const AUTHOR = { id: "user-1", name: "Test User" };
const MINIMAL = {
  id: "0193f5e6-c5f0-7000-8000-000000000001",
  acp_version: "0.2",
  object_type: "aco",
  source_type: "manual",
  created: "2026-04-13T00:00:00Z",
  author: AUTHOR,
};

describe("validateACO — content_hash", () => {
  it("accepts an ACO whose body matches its hash", async () => {
    const aco = await createACO({ source_type: "manual", author: AUTHOR, body: "A body worth hashing." });
    expect(validateACO(aco.frontmatter, aco.body)).toMatchObject({ valid: true, errors: null });
  });

  it("fails an ACO whose body was edited after hashing", async () => {
    const aco = await createACO({ source_type: "manual", author: AUTHOR, body: "A body worth hashing." });
    const result = validateACO(aco.frontmatter, `${aco.body} Edited.`);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      { path: "content_hash", message: expect.stringMatching(/does not match the body/) },
    ]);
  });

  it("does not check the hash when no body is given", async () => {
    const aco = await createACO({ source_type: "manual", author: AUTHOR, body: "A body worth hashing." });
    expect(validateACO(aco.frontmatter).valid).toBe(true);
  });

  it("reports schema errors and a hash mismatch together", () => {
    const fm = { ...MINIMAL, author: undefined, content_hash: "sha256:00" };
    const result = validateACO(fm, "body");
    expect(result.valid).toBe(false);
    expect(result.errors?.map((e) => e.path).sort()).toEqual(["author", "content_hash"]);
  });
});

describe("validateACO — warnings (object stays valid)", () => {
  const warn = (extra: Record<string, unknown>) => {
    const result = validateACO({ ...MINIMAL, ...extra });
    expect(result.valid).toBe(true);
    return result.warnings;
  };

  it("has no warnings for a minimal valid ACO or one made by createACO", async () => {
    expect(warn({})).toEqual([]);
    const aco = await createACO({ source_type: "manual", author: AUTHOR, body: "Hello there, a body." });
    expect(validateACO(aco.frontmatter, aco.body).warnings).toEqual([]);
  });

  it.each([
    ["link", "source_url"],
    ["converted_pdf", "source_file"],
    ["converted_doc", "source_file"],
    ["converted_video", "media"],
    ["llm_capture", "source_context"],
  ])("warns when source_type %s has no %s", (source_type, field) => {
    expect(warn({ source_type })).toEqual([{ path: field, message: `source_type "${source_type}" requires ${field}` }]);
  });

  it("does not warn when the companion field is present", () => {
    expect(warn({ source_type: "link", source_url: "https://example.com/a" })).toEqual([]);
  });

  it.each([
    ["created", "2026-04-13T00:00:00"],
    ["created", "2026-04-13"],
    ["created", "yesterday"],
    ["created", "2026-13-40T00:00:00Z"],
    ["modified", "13/04/2026"],
    ["expiration", "2026-04-13 10:00"],
  ])("warns when %s is %s", (field, value) => {
    expect(warn({ [field]: value }).map((w) => w.path)).toEqual([field]);
  });

  it.each(["2026-04-13T00:00:00Z", "2026-04-13T00:00:00.123Z", "2026-04-13T10:30:00+02:00", "2026-04-13T10:30Z"])(
    "accepts %s as a timestamp",
    (created) => {
      expect(warn({ created })).toEqual([]);
    }
  );

  it("warns on more than 20 tags and a summary over 500 characters", () => {
    const tags = Array.from({ length: 21 }, (_, i) => `t${i}`);
    expect(warn({ tags, summary: "x".repeat(501) }).map((w) => w.path)).toEqual(["tags", "summary"]);
    expect(warn({ tags: tags.slice(0, 20), summary: "x".repeat(500) })).toEqual([]);
  });

  describe("summary receipts (§3.17)", () => {
    const S1 = "The inn has 27 guest rooms.";
    const S2 = "Breakfast is served at the Farmhouse.";
    const summary = `${S1} ${S2}`;
    const receipt = (quote: string) => ({
      quote,
      start: 0,
      end: quote.length,
      url: "https://example.com/rooms",
      read_at: "2026-12-23T08:00:00Z",
      extractor: "acp-core/0.6.0",
      content_hash: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    const sentence = (text: string, start: number) => ({
      start,
      end: start + text.length,
      text,
      receipts: [receipt(text)],
    });
    const receipts = { summary: [sentence(S1, 0), sentence(S2, S1.length + 1)] };

    it("does not warn when every sentence still sits at its offsets", () => {
      expect(warn({ summary, receipts })).toEqual([]);
    });

    it("warns when the summary was edited after the receipts were made", () => {
      const edited = summary.replace("27", "28");
      expect(warn({ summary: edited, receipts })).toEqual([
        { path: "receipts.summary.0", message: expect.stringMatching(/summary changed after its receipts/) },
      ]);
    });

    it("warns when a shorter summary leaves a sentence out of range", () => {
      expect(warn({ summary: S1, receipts }).map((w) => w.path)).toEqual(["receipts.summary.1"]);
    });

    it("warns on summary receipts without a summary", () => {
      expect(warn({ receipts })).toEqual([
        { path: "receipts.summary", message: "receipts for a summary the ACO does not have" },
      ]);
    });

    it("warns when sentences overlap", () => {
      const overlapping = { summary: [sentence(S1, 0), sentence(S1.slice(4), 4)] };
      expect(warn({ summary, receipts: overlapping }).map((w) => w.path)).toEqual(["receipts.summary.1"]);
    });
  });
});
