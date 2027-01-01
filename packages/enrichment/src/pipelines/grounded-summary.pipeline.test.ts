import type { ACO, SummarySentenceReceipts } from "@atomic-content-protocol/core";
import { ACOFrontmatterSchema, verifyReceipt } from "@atomic-content-protocol/core";
import { describe, expect, it } from "vitest";
import { BatchEnricher } from "../batch/batch-enricher.js";
import type { IEnrichmentProvider, StructuredSchema } from "../providers/provider.interface.js";
import { RECEIPTS_VERSION } from "../utils/receipt-source.js";
import { GroundedSummaryPipeline } from "./grounded-summary.pipeline.js";
import { SummaryPipeline } from "./summary.pipeline.js";
import { UnifiedPipeline } from "./unified.pipeline.js";

// An invented page: no real business.
const PAGE = [
  "Harbor Lodge is a small hotel on the north shore of Lake Arden.",
  "The lodge has 27 guest rooms and four cottages, each with a private porch.",
  "Check-in is after 4:00 pm and check-out is before 11:00 am.",
  "Breakfast is served daily at the Boathouse restaurant from 7:00 am.",
  "Pets are welcome in the cottages for a fee of $40 per night.",
].join("\n");

const URL = "https://example.com/harbor-lodge";

function makeACO(frontmatter: Record<string, unknown> = {}, body = PAGE): ACO {
  return {
    frontmatter: {
      id: "0193f5e6-c5f0-7000-8000-000000000001",
      acp_version: "0.2",
      object_type: "aco",
      source_type: "link",
      created: "2026-12-23T08:00:00Z",
      author: { id: "user-1", name: "Test User" },
      title: "Harbor Lodge",
      source_url: URL,
      fetch_status: { ok: true, fetchedWith: "fetch" },
      ...frontmatter,
    },
    body,
  };
}

// Passages as a model copies them: lower case, a dropped word, one not on the page.
const PASSAGES = [
  "harbor lodge is a small hotel on the north shore of Lake Arden",
  "The lodge has 27 guest rooms and four cottages",
  "Breakfast is served daily at the Boathouse restaurant",
  "A heated indoor pool is open all year round",
];
// Located passages are numbered 1..3 in the writer's prompt (the pool one is not found).
const SENTENCES = [
  { sentence: "Harbor Lodge is a small hotel on Lake Arden with 27 guest rooms and four cottages.", passages: [1, 2] },
  { sentence: "Breakfast is served daily at its Boathouse restaurant.", passages: [3] },
];

const UNIFIED = {
  tags: ["hotel", "lake"],
  summary: "An ordinary summary. It has no receipts.",
  classification: "reference",
  key_entities: [{ type: "organization", name: "Harbor Lodge", confidence: 0.9 }],
  language: "en",
};

interface FakeProvider extends IEnrichmentProvider {
  prompts: Record<string, string[]>;
}

function fakeProvider(answers: { passages?: unknown; sentences?: unknown } = {}): FakeProvider {
  const prompts: Record<string, string[]> = {};
  return {
    name: "fake",
    model: "fake-model",
    prompts,
    complete: async () => "A plain summary from SummaryPipeline.",
    structuredComplete: async <T>(prompt: string, schema: StructuredSchema) => {
      prompts[schema.name] = [...(prompts[schema.name] ?? []), prompt];
      if (schema.name === "pick_passages") return { passages: answers.passages ?? PASSAGES } as T;
      if (schema.name === "write_summary") return { sentences: answers.sentences ?? SENTENCES } as T;
      return UNIFIED as T;
    },
  };
}

const entriesOf = (aco: ACO) =>
  (aco.frontmatter["receipts"] as { summary?: SummarySentenceReceipts[] } | undefined)?.summary ?? [];

describe("GroundedSummaryPipeline", () => {
  it("writes a summary whose every sentence has receipts that verify against the body", async () => {
    const result = await new GroundedSummaryPipeline().enrich(makeACO(), fakeProvider());
    const fm = result.aco.frontmatter;
    const summary = fm["summary"] as string;
    const entries = entriesOf(result.aco);

    expect(summary).toBe(SENTENCES.map((s) => s.sentence).join(" "));
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(entry.receipts.length).toBeGreaterThan(0);
      for (const receipt of entry.receipts) {
        expect(verifyReceipt(receipt, PAGE)).toEqual({ ok: true });
        expect(receipt.url).toBe(URL);
      }
    }
    expect(entries[0]?.receipts.map((r) => r.quote)).toEqual([
      "Harbor Lodge is a small hotel on the north shore of Lake Arden",
      "The lodge has 27 guest rooms and four cottages",
    ]);
    expect(fm["receipts_version"]).toBe(RECEIPTS_VERSION);
    expect((fm["provenance"] as Record<string, { pipeline?: string }>)["summary"]?.pipeline).toBe("grounded-summary");
    expect(ACOFrontmatterSchema.safeParse(fm).success).toBe(true);
  });

  it("writes attested_by on each sentence only with attest", async () => {
    const plain = await new GroundedSummaryPipeline().enrich(makeACO(), fakeProvider());
    expect(JSON.stringify(plain.aco.frontmatter)).not.toContain("attested_by");

    // Through BatchEnricher, which passes the option on.
    const enricher = new BatchEnricher(fakeProvider(), [new GroundedSummaryPipeline()]);
    const made = await enricher.enrichOne(makeACO(), { attest: true });
    const claim = { by: "@atomic-content-protocol/enrichment", method: "pipeline", at: expect.any(String) };
    expect(entriesOf(made).map((e) => e.attested_by)).toEqual([claim, claim]);
    expect(ACOFrontmatterSchema.safeParse(made.frontmatter).success).toBe(true);
  });

  it("points every sentence's offsets inside the final summary", async () => {
    const result = await new GroundedSummaryPipeline().enrich(makeACO(), fakeProvider());
    const summary = result.aco.frontmatter["summary"] as string;
    for (const entry of entriesOf(result.aco)) {
      expect(entry.end).toBeLessThanOrEqual(summary.length);
      expect(summary.slice(entry.start, entry.end)).toBe(entry.text);
    }
  });

  it("gives the writer the page's own words for each located passage, and never the unlocated one", async () => {
    const provider = fakeProvider();
    await new GroundedSummaryPipeline().enrich(makeACO(), provider);
    const [writePrompt] = provider.prompts["write_summary"] ?? [];
    expect(writePrompt).toContain("1. Harbor Lodge is a small hotel on the north shore of Lake Arden");
    expect(writePrompt).toContain("0. (title) Harbor Lodge");
    expect(writePrompt).not.toContain("indoor pool");
  });

  it("drops a sentence that names no located passage, or only the title", async () => {
    const sentences = [
      SENTENCES[0],
      { sentence: "It is the best hotel in the region.", passages: [0] },
      { sentence: "It has an indoor pool.", passages: [4, 9] },
      SENTENCES[1],
    ];
    const result = await new GroundedSummaryPipeline().enrich(makeACO(), fakeProvider({ sentences }));
    expect(result.aco.frontmatter["summary"]).toBe(SENTENCES.map((s) => s.sentence).join(" "));
    expect(entriesOf(result.aco).map((e) => e.text)).toEqual(SENTENCES.map((s) => s.sentence));
  });

  it("never cuts a sentence: one that would pass 500 characters is dropped whole", async () => {
    const long = `Harbor Lodge offers ${"rooms, cottages, porches and lake views, ".repeat(12)}all year.`;
    expect(long.length).toBeGreaterThan(400);
    const sentences = [SENTENCES[0], { sentence: long, passages: [2] }, SENTENCES[1]];
    const result = await new GroundedSummaryPipeline().enrich(makeACO(), fakeProvider({ sentences }));
    const summary = result.aco.frontmatter["summary"] as string;

    expect(summary.length).toBeLessThanOrEqual(500);
    expect(summary).toBe(SENTENCES.map((s) => s.sentence).join(" "));
    expect(summary).not.toContain("porches and lake views");
  });

  it("keeps the summary at exactly 500 characters, counting the space that joins sentences", async () => {
    const sentence = (n: number) => `${"Harbor Lodge has rooms ".repeat(20)}`.slice(0, n - 1) + ".";
    const fits = [
      { sentence: sentence(250), passages: [1] },
      { sentence: sentence(249), passages: [2] },
    ];
    const kept = await new GroundedSummaryPipeline().enrich(makeACO(), fakeProvider({ sentences: fits }));
    expect((kept.aco.frontmatter["summary"] as string).length).toBe(500);
    expect(entriesOf(kept.aco)).toHaveLength(2);

    const over = [fits[0], { sentence: sentence(250), passages: [2] }];
    const dropped = await new GroundedSummaryPipeline().enrich(makeACO(), fakeProvider({ sentences: over }));
    expect(dropped.aco.frontmatter["summary"]).toBe(sentence(250));
    expect(entriesOf(dropped.aco)).toHaveLength(1);
  });

  it("never makes a receipt of the title, even when the body repeats it", async () => {
    const title = "Harbor Lodge on Lake Arden";
    const body = `${title}\n${PAGE}`;
    const provider = fakeProvider({ passages: [title, ...PASSAGES] });
    const result = await new GroundedSummaryPipeline().enrich(makeACO({ title }, body), provider);
    const quotes = entriesOf(result.aco).flatMap((e) => e.receipts.map((r) => r.quote));
    expect(quotes).not.toContain(title);
    expect(provider.prompts["write_summary"]?.[0]).not.toContain(`1. ${title}`);
  });

  it("makes receipts that verify against a body with CRLF line ends, padding and decomposed accents", async () => {
    const raw = `\r\n  ${PAGE.replace(/\n/g, "\r\n").replace("north shore", "no\u0301rth shore")}  \r\n`;
    // The page holds the decomposed form; the model copies the composed one.
    const passages = [PASSAGES[0]!.replace("north", "n\u00f3rth"), ...PASSAGES.slice(1)];
    const result = await new GroundedSummaryPipeline().enrich(makeACO({}, raw), fakeProvider({ passages }));
    expect(entriesOf(result.aco)).toHaveLength(2);
    // The quote is the page's text, normalised to NFC, at offsets in the normalised body.
    expect(entriesOf(result.aco)[0]?.receipts[0]?.quote).toBe(
      "Harbor Lodge is a small hotel on the n\u00f3rth shore of Lake Arden"
    );
    for (const entry of entriesOf(result.aco)) {
      for (const receipt of entry.receipts) expect(verifyReceipt(receipt, raw)).toEqual({ ok: true });
    }
  });

  it("returns the ACO unchanged, without throwing, when an answer is not shaped like its schema", async () => {
    for (const answers of [{ passages: "a string" }, { sentences: "a string" }, { sentences: [{ sentence: 3 }] }]) {
      const aco = makeACO();
      const result = await new GroundedSummaryPipeline().enrich(aco, fakeProvider(answers));
      expect(result.aco).toBe(aco);
    }
  });

  it("returns the ACO unchanged after one call when no passage is on the page", async () => {
    const aco = makeACO();
    const provider = fakeProvider({ passages: ["A heated indoor pool is open all year round", "Harbor Lodge"] });
    const result = await new GroundedSummaryPipeline().enrich(aco, provider);
    expect(result.aco).toBe(aco);
    expect(provider.prompts["write_summary"]).toBeUndefined();
  });

  it("returns the ACO unchanged when no written sentence can be backed", async () => {
    const aco = makeACO();
    const result = await new GroundedSummaryPipeline().enrich(
      aco,
      fakeProvider({ sentences: [{ sentence: "A lovely place.", passages: [0] }] })
    );
    expect(result.aco).toBe(aco);
  });

  it("makes no model call unless the body is a page that was fetched from an http(s) source_url", async () => {
    for (const aco of [
      makeACO({ source_url: undefined }),
      makeACO({ created: "2026-12-23" }),
      makeACO({}, "Short."),
      makeACO({ fetch_status: { ok: false, code: "FETCH_FAILED" } }, `Harbor Lodge \u2014 ${URL} ${PAGE}`),
      makeACO({ source_type: "manual" }),
    ]) {
      const provider = fakeProvider();
      const result = await new GroundedSummaryPipeline().enrich(aco, provider);
      expect(result.aco).toBe(aco);
      expect(result.model).toBe("skipped");
      expect(Object.keys(provider.prompts)).toHaveLength(0);
    }
  });

  it("leaves an existing summary alone unless forced, and keeps other receipts keys when it writes", async () => {
    const provider = fakeProvider();
    const human = makeACO({ summary: "Written by a person." });
    expect((await new GroundedSummaryPipeline().enrich(human, provider)).aco).toBe(human);

    const forced = await new GroundedSummaryPipeline().enrich(
      makeACO({ summary: "Written by a person.", receipts: { other: ["kept"] } }),
      provider,
      { force: true }
    );
    expect(forced.aco.frontmatter["summary"]).toBe(SENTENCES.map((s) => s.sentence).join(" "));
    expect((forced.aco.frontmatter["receipts"] as Record<string, unknown>)["other"]).toEqual(["kept"]);
  });
});

describe("GroundedSummaryPipeline before UnifiedPipeline", () => {
  it("Unified still fills tags, entities, classification and language, and keeps the grounded summary", async () => {
    const enricher = new BatchEnricher(fakeProvider(), [new GroundedSummaryPipeline(), new UnifiedPipeline()]);
    for (const options of [undefined, { force: true }]) {
      const fm = (await enricher.enrichOne(makeACO(), options)).frontmatter;
      expect(fm["tags"]).toEqual(UNIFIED.tags);
      expect(fm["key_entities"]).toEqual(UNIFIED.key_entities);
      expect(fm["classification"]).toBe("reference");
      expect(fm["language"]).toBe("en");
      expect(fm["summary"]).toBe(SENTENCES.map((s) => s.sentence).join(" "));
      expect(entriesOf({ frontmatter: fm, body: PAGE })).toHaveLength(2);
    }
  });

  it("a malformed grounding answer does not lose the ACO in a batch: Unified still writes everything", async () => {
    const enricher = new BatchEnricher(fakeProvider({ passages: "a string" }), [
      new GroundedSummaryPipeline(),
      new UnifiedPipeline(),
    ]);
    const batch = await enricher.enrichMany([makeACO()]);
    expect(batch.errors).toEqual([]);
    expect(batch.results[0]?.frontmatter["summary"]).toBe(UNIFIED.summary);
    expect(batch.results[0]?.frontmatter["tags"]).toEqual(UNIFIED.tags);
  });

  it("Unified writes an ordinary summary when grounding finds nothing", async () => {
    const provider = fakeProvider({ passages: ["nothing like this is on the page at all"] });
    const enricher = new BatchEnricher(provider, [new GroundedSummaryPipeline(), new UnifiedPipeline()]);
    const fm = (await enricher.enrichOne(makeACO())).frontmatter;
    expect(fm["summary"]).toBe(UNIFIED.summary);
    expect(fm["receipts"]).toBeUndefined();
  });
});

describe("summaries with receipts in the other pipelines", () => {
  const grounded = async () => (await new GroundedSummaryPipeline().enrich(makeACO(), fakeProvider())).aco;

  it("Unified and SummaryPipeline leave a summary with receipts alone, even with force", async () => {
    const aco = await grounded();
    const unified = await new UnifiedPipeline().enrich(aco, fakeProvider(), { force: true });
    expect(unified.aco.frontmatter["summary"]).toBe(aco.frontmatter["summary"]);
    expect(entriesOf(unified.aco)).toEqual(entriesOf(aco));

    const single = await new SummaryPipeline().enrich(aco, fakeProvider(), { force: true });
    expect(single.aco).toBe(aco);
    expect(single.model).toBe("skipped");
  });

  it("a grounded summary whose receipts no longer hold is an ordinary summary again", async () => {
    const aco = await grounded();
    // The page was fetched again and changed: the receipts name the old text.
    const refetched = { frontmatter: aco.frontmatter, body: PAGE.replace("27", "28") };
    const afterRefetch = await new UnifiedPipeline().enrich(refetched, fakeProvider(), { force: true });
    expect(afterRefetch.aco.frontmatter["summary"]).toBe(UNIFIED.summary);
    expect(afterRefetch.aco.frontmatter["receipts"]).toBeUndefined();
    expect(afterRefetch.aco.frontmatter["receipts_version"]).toBeUndefined();

    // A person edited the summary: the entries' text is no longer at their offsets.
    const edited = {
      frontmatter: { ...aco.frontmatter, summary: `Edited. ${aco.frontmatter["summary"]}` },
      body: PAGE,
    };
    const afterEdit = await new SummaryPipeline().enrich(edited, fakeProvider(), { force: true });
    expect(afterEdit.aco.frontmatter["summary"]).toBe("A plain summary from SummaryPipeline.");
    expect(afterEdit.aco.frontmatter["receipts"]).toBeUndefined();
  });

  it("a summary they write clears receipts left from an earlier one, keeping other receipts keys", async () => {
    // An emptied summary with its receipts still there (e.g. cleared by hand).
    const stale = {
      ...(await grounded()).frontmatter,
      summary: "",
      receipts: { summary: entriesOf(await grounded()), other: ["kept"] },
    };
    const unified = await new UnifiedPipeline().enrich({ frontmatter: stale, body: PAGE }, fakeProvider());
    expect(unified.aco.frontmatter["summary"]).toBe(UNIFIED.summary);
    expect(unified.aco.frontmatter["receipts"]).toEqual({ other: ["kept"] });

    const single = await new SummaryPipeline().enrich(
      { frontmatter: { ...stale, receipts: { summary: entriesOf(await grounded()) } }, body: PAGE },
      fakeProvider()
    );
    expect(single.aco.frontmatter["summary"]).toBe("A plain summary from SummaryPipeline.");
    expect(single.aco.frontmatter["receipts"]).toBeUndefined();
  });
});
