import type { ACO, Fact } from "@atomic-content-protocol/core";
import {
  ACOFrontmatterSchema,
  EXTRACTOR_VERSION,
  FALLBACK_EXTRACTOR_VERSION,
  MAX_FACTS,
  snapQuote,
  verifyReceipt,
} from "@atomic-content-protocol/core";
import { describe, expect, it, vi } from "vitest";
import { AnthropicProvider } from "../providers/anthropic.provider.js";
import { OpenAIProvider } from "../providers/openai.provider.js";
import type { IEnrichmentProvider } from "../providers/provider.interface.js";
import { ProviderRouter } from "../router/provider-router.js";
import { extractFacts, FactsOutputSchema } from "../utils/facts.js";
import { RECEIPTS_VERSION } from "../utils/receipt-source.js";
import { FactsPipeline } from "./facts.pipeline.js";
import { UnifiedPipeline } from "./unified.pipeline.js";

// An invented page: no real business.
const PAGE = [
  "Harbor Lodge is a small hotel on the north shore of Lake Arden.",
  "The lodge has 27 guest rooms and four cottages, each with a private porch, a fireplace, a reading chair and a view across the water to the old stone lighthouse on the point.",
  "Check-in is after 4:00 pm and check-out is before 11:00 am.",
  "Breakfast is served daily at the Boathouse restaurant from 7:00 am.",
  "Pets are welcome in the cottages for a fee of $40 per night.",
  "Call the front desk at 555-0142 to book a room.",
].join("\n");

const URL = "https://example.com/harbor-lodge";
const CREATED = "2026-12-23T08:00:00Z";

function makeACO(frontmatter: Record<string, unknown> = {}, body = PAGE): ACO {
  return {
    frontmatter: {
      id: "0193f5e6-c5f0-7000-8000-000000000001",
      acp_version: "0.2",
      object_type: "aco",
      source_type: "link",
      created: CREATED,
      author: { id: "user-1", name: "Test User" },
      title: "Harbor Lodge",
      source_url: URL,
      fetch_status: { ok: true, fetchedWith: "fetch" },
      ...frontmatter,
    },
    body,
  };
}

type Proposed = { type: string; value: string; passage: string };

function fakeProvider(facts: unknown[]): IEnrichmentProvider & { calls: number } {
  const provider = {
    name: "fake",
    model: "fake-model",
    calls: 0,
    complete: async () => "",
    structuredComplete: async <T>() => {
      provider.calls += 1;
      return { facts } as T;
    },
  };
  return provider;
}

const ROOMS: Proposed = {
  type: "number",
  value: "27 guest rooms",
  passage: "The lodge has 27 guest rooms and four cottages",
};
const CHECK_IN: Proposed = { type: "hours", value: "after 4:00 pm", passage: "Check-in is after 4:00 pm" };
const PETS: Proposed = {
  type: "price",
  value: "$40 per night",
  passage: "Pets are welcome in the cottages for a fee of $40 per night.",
};

describe("FactsPipeline", () => {
  it("writes facts whose receipts verify against the body, with receipts_version and provenance", async () => {
    const result = await new FactsPipeline().enrich(makeACO(), fakeProvider([ROOMS, CHECK_IN, PETS]));
    const fm = result.aco.frontmatter;
    const facts = fm["facts"] as Fact[];

    expect(facts.map((f) => f.value)).toEqual(["27 guest rooms", "after 4:00 pm", "$40 per night"]);
    for (const fact of facts) {
      expect(verifyReceipt(fact.receipt, PAGE)).toEqual({ ok: true });
      expect(fact.receipt.url).toBe(URL);
      expect(fact.receipt.read_at).toBe(CREATED);
      expect(fact.receipt.extractor).toBe(EXTRACTOR_VERSION);
    }
    expect(fm["receipts_version"]).toBe(RECEIPTS_VERSION);
    expect((fm["provenance"] as Record<string, { pipeline?: string }>)["facts"]?.pipeline).toBe("facts");
    expect(ACOFrontmatterSchema.safeParse(fm).success).toBe(true);
    expect(result.model).toBe("fake-model");
  });

  it("writes attested_by only with attest, and never on facts it did not make", async () => {
    const plain = await new FactsPipeline().enrich(makeACO(), fakeProvider([ROOMS]));
    expect(JSON.stringify(plain.aco.frontmatter)).not.toContain("attested_by");

    const options = { attest: true, tool: "test-tool@1.0.0" };
    const made = await new FactsPipeline().enrich(makeACO(), fakeProvider([ROOMS, PETS]), options);
    const facts = made.aco.frontmatter["facts"] as Fact[];
    expect(facts.map((f) => f.attested_by)).toEqual([
      { by: "test-tool@1.0.0", method: "pipeline", at: expect.any(String) },
      { by: "test-tool@1.0.0", method: "pipeline", at: expect.any(String) },
    ]);
    expect(ACOFrontmatterSchema.safeParse(made.aco.frontmatter).success).toBe(true);

    // Facts already on the ACO (a caller's) are left as they are.
    const callers = plain.aco.frontmatter["facts"];
    const kept = await new FactsPipeline().enrich(makeACO({ facts: callers }), fakeProvider([PETS]), options);
    expect(kept.aco.frontmatter["facts"]).toEqual(callers);
  });

  it("quotes the body's own words, not the model's copy", async () => {
    const sloppy = { ...PETS, passage: "pets are welcome in the cottages for a fee of $40 per night" };
    const result = await new FactsPipeline().enrich(makeACO(), fakeProvider([sloppy]));
    const [fact] = result.aco.frontmatter["facts"] as Array<{ receipt: { quote: string } }>;
    expect(fact?.receipt.quote).toBe("Pets are welcome in the cottages for a fee of $40 per night");
  });

  it("drops a fact whose passage is not in the body", async () => {
    const invented = { type: "offering", value: "indoor pool", passage: "A heated indoor pool is open all year round" };
    const result = await new FactsPipeline().enrich(makeACO(), fakeProvider([invented, ROOMS]));
    expect((result.aco.frontmatter["facts"] as Array<{ value: string }>).map((f) => f.value)).toEqual([
      "27 guest rooms",
    ]);
  });

  it("drops a fact whose value is not in the snapped passage, even when the passage snaps", async () => {
    // One wrong number inside a long passage still snaps to the real sentence.
    const wrong = {
      type: "number",
      value: "72 guest rooms",
      passage:
        "The lodge has 72 guest rooms and four cottages, each with a private porch, a fireplace, a reading chair and a view across the water to the old stone lighthouse on the point.",
    };
    // Snapping needs about 30 words to tolerate one wrong word (LAB-1857).
    expect(snapQuote(wrong.passage, PAGE)?.quote).toBe(
      "The lodge has 27 guest rooms and four cottages, each with a private porch, a fireplace, a reading chair and a view across the water to the old stone lighthouse on the point"
    );
    const result = await new FactsPipeline().enrich(makeACO(), fakeProvider([wrong, CHECK_IN]));
    expect((result.aco.frontmatter["facts"] as Array<{ value: string }>).map((f) => f.value)).toEqual([
      "after 4:00 pm",
    ]);
  });

  it("drops a fact whose passage is only the title, and repeats of the same fact", async () => {
    // Pages usually repeat the title as a heading, so the passage is in the body.
    const title = "Harbor Lodge on Lake Arden";
    const titleFact = { type: "name", value: "Harbor Lodge", passage: title };
    const body = `${title}\n${PAGE}`;
    expect(snapQuote(title, body)).not.toBeNull();
    const result = await new FactsPipeline().enrich(
      makeACO({ title }, body),
      fakeProvider([titleFact, ROOMS, { ...ROOMS }])
    );
    expect((result.aco.frontmatter["facts"] as Array<{ value: string }>).map((f) => f.value)).toEqual([
      "27 guest rooms",
    ]);
  });

  it(`keeps at most ${MAX_FACTS} facts`, async () => {
    // Distinct facts that all verify: each value is a different phrase of the same sentence.
    const words = PAGE.split("\n")[1]!.split(" ");
    const candidates = Array.from({ length: MAX_FACTS + 5 }, (_, i) => ({
      type: "other",
      value: words[i % words.length]!,
      passage: PAGE.split("\n")[1]!,
    })).map((f, i) => ({ ...f, type: i < words.length ? "other" : "offering" }));
    const result = await new FactsPipeline().enrich(makeACO(), fakeProvider(candidates));
    const facts = result.aco.frontmatter["facts"] as unknown[];
    expect(facts).toHaveLength(MAX_FACTS);
    // Proposals are read up to 3x the cap; the cap itself applies to facts kept.
    expect(FactsOutputSchema.parse({ facts: Array.from({ length: 50 }, () => ROOMS) })).toHaveLength(MAX_FACTS * 3);
  });

  it("returns the ACO unchanged, without provenance, when no fact survives", async () => {
    const aco = makeACO();
    const invented = { type: "offering", value: "indoor pool", passage: "A heated indoor pool is open all year round" };
    const result = await new FactsPipeline().enrich(aco, fakeProvider([invented]));
    expect(result.aco).toBe(aco);
    expect(result.model).toBe("fake-model");
  });

  it("makes no model call unless the body is a page that was fetched from an http(s) source_url", async () => {
    for (const aco of [
      makeACO({ source_url: undefined }),
      makeACO({ source_url: "ftp://example.com/x" }),
      makeACO({ created: "yesterday" }),
      makeACO({}, "Too short."),
      // A failed fetch leaves a placeholder body: the title and URL, or a block page.
      makeACO(
        { fetch_status: { ok: false, code: "EXTRACTION_TOO_THIN" } },
        `Harbor Lodge on Lake Arden \u2014 ${URL} ${PAGE}`
      ),
      makeACO({ fetch_status: undefined }),
      // The body is the user's own text, not something read from source_url.
      makeACO({ source_type: "manual" }),
      makeACO({ source_type: "llm_capture" }),
    ]) {
      const provider = fakeProvider([ROOMS]);
      const result = await new FactsPipeline().enrich(aco, provider);
      expect(result.aco).toBe(aco);
      expect(result.model).toBe("skipped");
      expect(provider.calls).toBe(0);
    }
  });

  it("leaves existing facts alone unless force is set", async () => {
    const existing = [{ type: "note", value: "kept" }];
    const provider = fakeProvider([ROOMS]);
    const skipped = await new FactsPipeline().enrich(makeACO({ facts: existing }), provider);
    expect(skipped.aco.frontmatter["facts"]).toBe(existing);
    expect(provider.calls).toBe(0);

    const forced = await new FactsPipeline().enrich(makeACO({ facts: existing }), provider, { force: true });
    expect((forced.aco.frontmatter["facts"] as Array<{ value: string }>)[0]?.value).toBe("27 guest rooms");
  });

  it("never lowers an existing receipts_version", async () => {
    const result = await new FactsPipeline().enrich(makeACO({ receipts_version: 3 }), fakeProvider([ROOMS]));
    expect(result.aco.frontmatter["receipts_version"]).toBe(3);
  });

  it("stamps the fallback extractor when the page came through the fetch fallback", async () => {
    const result = await new FactsPipeline().enrich(
      makeACO({ fetch_status: { ok: true, fetchedWith: "fallback" } }),
      fakeProvider([ROOMS])
    );
    const [fact] = result.aco.frontmatter["facts"] as Array<{ receipt: { extractor: string } }>;
    expect(fact?.receipt.extractor).toBe(FALLBACK_EXTRACTOR_VERSION);
  });

  it("does not change what UnifiedPipeline writes", async () => {
    const unifiedOutput = {
      tags: ["hotel"],
      summary: "Harbor Lodge is a small hotel. It has 27 rooms.",
      classification: "reference",
      key_entities: [],
      language: "en",
    };
    const provider: IEnrichmentProvider = {
      name: "fake",
      model: "fake-model",
      complete: async () => "",
      structuredComplete: async <T>(_p: string, schema: { name: string }) =>
        (schema.name === "extract_facts" ? { facts: [ROOMS] } : unifiedOutput) as T,
    };
    const alone = await new UnifiedPipeline().enrich(makeACO(), provider);
    const afterFacts = await new UnifiedPipeline().enrich(
      (await new FactsPipeline().enrich(makeACO(), provider)).aco,
      provider
    );
    for (const field of ["tags", "summary", "classification", "key_entities", "language"]) {
      expect(afterFacts.aco.frontmatter[field]).toEqual(alone.aco.frontmatter[field]);
    }
  });
});

describe("extractFacts through ProviderRouter", () => {
  const payload = JSON.stringify({ facts: [ROOMS, PETS, ...Array.from({ length: 14 }, () => CHECK_IN)] });
  const source = { url: URL, readAt: CREATED };

  it("works with Anthropic structured output, whose schema has no maxItems", async () => {
    const create = vi.fn().mockResolvedValue({ content: [{ type: "text", text: payload }], stop_reason: "end_turn" });
    const anthropic = new AnthropicProvider("k", "claude-haiku-4-5", { client: { messages: { create } } as never });
    const out = await extractFacts(PAGE, "Harbor Lodge", new ProviderRouter([anthropic]), source);

    expect(out.facts.map((f) => f.value)).toEqual(["27 guest rooms", "$40 per night", "after 4:00 pm"]);
    expect(out.proposed).toBe(16);
    expect(out.model).toBe("claude-haiku-4-5");
    const schema = create.mock.calls[0]![0].output_config.format.schema;
    expect(schema.properties.facts).not.toHaveProperty("maxItems");
  });

  it("works with OpenAI function calling", async () => {
    const create = vi.fn().mockResolvedValue({
      choices: [
        {
          message: { tool_calls: [{ type: "function", function: { name: "extract_facts", arguments: payload } }] },
        },
      ],
    });
    const openai = new OpenAIProvider("k", "gpt-4o-mini", {
      client: { chat: { completions: { create } }, embeddings: { create: vi.fn() } } as never,
    });
    const out = await extractFacts(PAGE, "Harbor Lodge", new ProviderRouter([openai]), source);
    expect(out.facts.map((f) => f.value)).toEqual(["27 guest rooms", "$40 per night", "after 4:00 pm"]);
    expect(out.model).toBe("gpt-4o-mini");
    for (const fact of out.facts) expect(verifyReceipt(fact.receipt, PAGE)).toEqual({ ok: true });
  });

  it("returns no facts, without throwing, when the output is not shaped like the schema", async () => {
    for (const bad of ["not an object", { facts: "a string" }, null]) {
      const provider: IEnrichmentProvider = {
        name: "fake",
        model: "fake-model",
        complete: async () => "",
        structuredComplete: async <T>() => bad as T,
      };
      expect(await extractFacts(PAGE, "Harbor Lodge", provider, source)).toEqual({
        facts: [],
        proposed: 0,
        model: "fake-model",
      });
    }
  });

  it("applies the 12-fact cap to the facts kept, so failed proposals do not use it up", async () => {
    const offPage = Array.from({ length: MAX_FACTS }, (_, i) => ({
      type: "other",
      value: `thing ${i}`,
      passage: `A heated indoor pool number ${i} is open all year`,
    }));
    const out = await extractFacts(PAGE, "Harbor Lodge", fakeProvider([...offPage, ROOMS, ROOMS, PETS]), source);
    expect(out.facts.map((f) => f.value)).toEqual(["27 guest rooms", "$40 per night"]);
  });

  it("makes receipts that verify against the raw body when it has CRLF line ends, padding or decomposed accents", async () => {
    const raw = `  \r\n${PAGE.replace(/\n/g, "\r\n").replace("Boathouse", "Boathouse Cafe\u0301")}\r\n  `;
    const cafe = {
      type: "offering",
      value: "Boathouse Caf\u00e9",
      passage: "Breakfast is served daily at the Boathouse Caf\u00e9 restaurant",
    };
    const out = await extractFacts(raw, "Harbor Lodge", fakeProvider([ROOMS, cafe]), source);
    expect(out.facts).toHaveLength(2);
    for (const fact of out.facts) expect(verifyReceipt(fact.receipt, raw)).toEqual({ ok: true });
  });
});
