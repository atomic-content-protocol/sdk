# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.10.0] - 2027-01-02

### Upgrade notes
- **web:** enriching a new or changed page now takes up to 4 model calls instead of 1, and adds roughly 1,000 to 1,800 tokens of receipts to its object. Unchanged pages still take none. A host that builds from a fresh checkout enriches every page on every deploy.

### Security
- **core:** a receipt's quote with long runs of spaces could hold `recheckReceipts` and `checkPage` for minutes (exponential backtracking, receipts from extractor versions 1 and 2 only). A page with many unclosed `<link` tags made `checkPage` slow in the same way, up to 5 seconds for 2 MB. Both now take time in line with their length (LAB-1904).
- **core:** the page fetch also refuses `fec0::/10`, the old private IPv6 range.

### Added
- **core:** `checkPage` takes `maxSourcePages` and `maxReceipts` to lower its limits, and returns the object's `summary`. The `FetchedDocument` type is exported (LAB-1904).
- **website:** `/check` and `POST /api/check` take the address of any public page, find its Atomic Content Object through the page's link, check its receipts and say which host published it. A page without one gets a plain answer and a link to the new install steps. Stacklist card links still work, and now use the card's full receipts (LAB-1904).
- **website:** `/getting-started/publish/`, how to publish an object on plain HTML, WordPress, Webflow, Squarespace or your own server (LAB-1905).
- **web:** `acp-web build` writes facts and a summary with receipts, so `acp-check` can check a built site against its live pages (LAB-1907). `--backfill` adds them to unchanged pages built before this. The manifest records `receipts` for each page.
- **mcp:** new package `packages/mcp`, not on npm yet: an MCP server over stdio with one tool, `check_page`, that returns a page's facts with their quotes, sources and verdicts (LAB-1906). It replaces the deprecated server of the same name.
- **core:** `checkPage` and `fetchPageForUrl` take a `fetch` option, so a caller can supply one whose connection goes only to an address it checked. The default is unchanged.

### Fixed
- **web:** an object served at its `.md` address links back to the page's own address when that ends in a slash (`/about/`), as the draft exchange asks.
- **web:** an object read from a compressed origin is no longer served with the origin's `content-encoding` and compressed `content-length`, which did not match the decompressed body. Its strong `etag` becomes a weak one.

## [0.9.0] - 2027-01-01

### Upgrade notes
- `createACO` now writes `acp_version: "0.3"` instead of `"0.2"`. Nothing else in its output changes, and both versions are valid. Check any code or snapshot that expects exactly `"0.2"`.
- Text read from a page changes, so `content_hash` and quote offsets do too: new receipts say `acp-core-extract/3`. Receipts from versions 1 and 2 can still be checked. On an unchanged page they now read as `still_stated`, not `verified`. An older SDK may answer `cannot_check` for a version 3 receipt.

### Fixed
- **core:** a tag inside a line (`a`, `b`, `span`, `sup`, `wbr` and similar) no longer puts a space in the page's text: `<b>Porto</b>, known as` reads "Porto, known as", not "Porto , known as" (LAB-1903). Block tags, two elements side by side, and a tag between two numbers still do, so `$140<span>2 nights</span>` never reads as $1402.

### Added
- **core:** `checkPage(url)` and the `acp-check` command (`npx @atomic-content-protocol/core <https://page>`) start from a page address, follow its Markdown link, validate the Atomic Content Object there and recheck its receipts, as the draft exchange describes. No model call. Public `https` addresses only, at most 20 source pages and 200 receipts for one object.
- **spec 0.3:** receipts (§3.17) and trust fields (§3.18) have their own spec version. It only adds optional fields, so every 0.2 object is still valid. `/spec/versions/` lists what each version changed and what a version number promises, and `GOVERNANCE.md` says how changes are decided.
- **spec §3.17:** rules that were only in the code are written down: which characters are trimmed before hashing, that a match cutting a number in half does not count, and how a fact's words are compared with its quote.
- **spec, draft:** `/spec/exchange/` proposes how a publisher serves Atomic Content Objects and a reader finds, fetches and checks them over HTTP. Not part of 0.3.
- **core:** `SPEC_VERSION`, and `migrate` from 0.2 to 0.3.
- **website:** JSON Schemas at `/schema/0.3/`, 66 test cases at `/conformance/0.3/cases.json`, and `/spec/implement/` for building without these libraries. New page on facts with receipts, and a home page that leads with them.
- **examples:** `examples/python-receipts`, a receipt checker in Python with no dependencies, run against the same cases in CI.
- **website:** `/check` and `POST /api/check` recheck the source quotes of a public Stacklist card, or of a pasted Atomic Content Object, against their live pages, and show the size of the source page as HTML, as plain Markdown and facts first (LAB-1898). Public card copies carry the quote without its offsets, hash or extractor, so those results are labelled "Quote found", never "Verified". A browser-only mode checks a pasted object against pasted page text with no server call. The page fetch connects only to the address it checked, on every redirect, and the answer is JSON that never contains the fetched page.
- **examples:** `examples/agent-tokens`, a benchmark harness that asks the same questions over raw HTML, plain markdown and facts-first, and grades the answers by code (LAB-1896). Method and harness only; the paid run has not happened, so it makes no claim yet. No package changes.

## [0.8.1] - 2027-01-01

Security release. Upgrade if you read Atomic Content Objects you did not write.

### Security
- **core:** `parseACO`, `parseAndValidateACO` and `FilesystemAdapter` no longer run JavaScript frontmatter. A file opening with `---js` had its frontmatter evaluated as code when it was parsed. It now throws a `ParseError`. YAML and JSON frontmatter are read as before. All earlier versions are affected.

## [0.8.0] - 2027-01-01

Receipts can be rechecked against the live page, and an ACO can say who stands behind a statement, when it was rechecked and what an AI engine got wrong (§3.18). Nothing changes in what the pipelines write unless `attest` is on, and extraction output is unchanged. Part of project Facts with receipts (LAB-1894, LAB-1895).

### Upgrade notes
- `attested_by` and `corrections` on an ACO, `attested_by` on a fact or summary entry, and `first_party` and `checks` on a receipt are now typed. An ACO that already used one of these names for something else was valid and no longer is. ACOs without them validate as before.
- If you store ACOs that callers send, call `withoutUnearnedClaims` on them. Removing only `receipts` and `facts` leaves a caller's `attested_by` on the ACO itself.

### Added
- **core:** `recheckReceipt(receipt)`, `recheckReceipts(receipts)` and `recheckAgainstText(receipt, { text, extractor })` answer whether a receipt's quote is still on the page, with no model call (§3.17, LAB-1894). The result is `verified`, `still_stated` (with the quote's offsets in the text read now), `gone`, or `cannot_check` with a reason (`malformed`, `fetch_failed`, `blocked_or_thin`, `truncated`, `extractor_changed`). The quote is matched exactly, and a match that cuts a number in half does not count ("40 per night" is not stated by "$140 per night", nor "140 rooms" by "1,140 rooms"). Text from another extractor is never `verified`, and never `gone`. A quote missing from a page read only in part is `cannot_check` (`truncated`), not `gone`. Each distinct URL is read once; `fetchPage` replaces the default `fetchPageForUrl`. Known limit: core recognises a block page only when it is under the too-thin gate (`isExtractionTooThin`), so a quote missing from a longer block or error page reads as `gone`. Also exported: `RECHECK_STATUSES` and `RecheckStatusSchema`.
- **core:** `FetchedPage.truncated` is `true` when part of the page was left out of `text`, by `maxChars` or because its HTML was too long to read whole. It is absent otherwise; extraction output is unchanged.
- **core, spec §3.18:** optional trust fields (LAB-1895): `attested_by` (`{ by, method, at }`, with the known `method` values `pipeline`, `person` and `domain`, an open set) on a fact, a summary entry or the ACO; `first_party` and `checks` (recheck history) on a receipt; `corrections` on the ACO, for what an AI engine got wrong. Exported as `AttestationSchema`, `ATTESTATION_METHODS`, `ReceiptRecheckSchema`, `CorrectionSchema`, `CORRECTION_STATUSES` and their types. Each is a claim by whoever wrote the ACO, not proof, and the spec says how to write and read them.
- **core:** `withoutUnearnedClaims(frontmatter, { allow })` removes the trust claims a caller is not entitled to make. `pipeline` can never be allowed, and a method this version does not know is removed unless allowed by name.
- **enrichment:** the `attest` option makes `FactsPipeline` and `GroundedSummaryPipeline` write `attested_by` with `method: pipeline` on what they make. Off by default, so their output is unchanged. `pipelineAttestation(tool)` builds the same record for callers of `extractFacts` and `groundedSummary`.

## [0.7.1] - 2026-12-26

YouTube video pages extract to the video's title, channel and description instead of the site footer that every video shared (customer report, 25 Dec). `EXTRACTOR_VERSION` moves to `acp-core-extract/2`.

### Fixed
- **core:** YouTube watch, shorts and live pages extract to the video's own title, channel and description instead of the site footer. YouTube renders client-side, so a plain fetch read only the footer ("About Press Copyright …"), the same text for every video: every video had the same body and content hash, and a cache keyed on that hash gave one video's summary to all of them. The video data comes from the player data embedded in the page (`ytInitialPlayerResponse.videoDetails`); when it is missing or unreadable, extraction falls back to the usual rules. The video's title and description also fill in `title` and `description` when the page's own meta tags are out of reach. A video with only a title and a line of description stays under `MIN_FETCHED_BODY_CHARS`, so it is still too thin to summarise.

### Changed
- **core:** `EXTRACTOR_VERSION` is `acp-core-extract/2` (and `FALLBACK_EXTRACTOR_VERSION` `acp-core-extract/2+fallback`), because extraction output changed for YouTube video pages. Text extracted from any other page is unchanged. Receipts keep the version of the text they were made against, so stored receipts still verify; a consumer comparing extractor versions treats `/1` text as from an older extractor.

## [0.7.0] - 2026-12-23

Facts and grounded summaries with receipts (§3.17) in enrichment: `FactsPipeline` and `GroundedSummaryPipeline` write `facts` and `receipts.summary` whose every receipt quotes the page and rechecks with `verifyReceipt`. Both are opt-in (not in `PIPELINE_NAMES`). Existing callers of `UnifiedPipeline`, `SummaryPipeline` and `BatchEnricher` see no change on ACOs without summary receipts. Part of project Facts with receipts (LAB-1860, LAB-1861, LAB-1864).

### Upgrade notes
- `ReceiptSchema` is stricter about `url` (absolute http(s), no surrounding whitespace) and `read_at` (ISO 8601 date-time with `Z` or `±hh:mm`). Receipts made with 0.6.0 from `new Date().toISOString()` and a page URL already pass.

### Added
- **enrichment:** `groundedSummary(text, title, provider, { url, readAt })` and `GroundedSummaryPipeline` (field `summary`, pipeline `grounded-summary`, LAB-1861): pick passages first, write only from them. The model picks 4 to 8 passages from the first 4,000 characters; each is snapped against the whole source text with core's `receiptFor`, and passages that do not snap or are only the title are dropped. A second call writes the summary from the located passages in the source's own words and names the passages each sentence uses. A sentence with no located passage is dropped, and sentences that would pass 500 characters are dropped whole, never cut. The pipeline writes `summary`, `receipts.summary` (keeping other `receipts` keys) and `receipts_version` (never lowering an existing one). When nothing can be backed, or an answer is not shaped like its schema, it changes nothing, so a following `UnifiedPipeline` writes an ordinary summary. Like `FactsPipeline`, it runs only for a link whose page was fetched; for other content, call `groundedSummary` with your own `url` and `readAt`. Not in `PIPELINE_NAMES`. Also exported: `PICK_PASSAGES_SCHEMA`, `WRITE_SUMMARY_SCHEMA`, the two prompt builders, `MAX_SUMMARY_CHARS`, `isGroundedSummary` and `withoutSummaryReceipts`.
- **enrichment:** `extractFacts(text, title, provider, { url, readAt })` and `FactsPipeline` (field `facts`, LAB-1860). The model proposes up to 12 facts, each with a passage it copied; every passage is snapped against the whole source text with core's `receiptFor`, and a fact is kept only when its passage snaps (and is not just the title) and its value is stated in the snapped quote (`isStatedIn`). At most 12 facts are kept (the cap counts kept facts, not proposals), and output not shaped like the schema yields no facts instead of an error. The pipeline runs only for a link whose page was fetched (`source_type: link`, `fetch_status.ok`, a body past the thin-body threshold); it writes `facts` and `receipts_version` (never lowering an existing one), takes the receipt's `url` from `source_url` and `read_at` from `created`, and stamps `FALLBACK_EXTRACTOR_VERSION` when `fetch_status.fetchedWith` is `"fallback"`. For other content, call `extractFacts` with your own `url` and `readAt`. It is not in `PIPELINE_NAMES`, so `PipelineName` is unchanged. Also exported: `FACTS_SCHEMA`, `FactsOutputSchema`, `FACT_TYPES`, `buildFactsPrompt`, `receiptSourceFor`, `receiptsVersionFor`, `RECEIPTS_VERSION` and the `ReceiptOrigin` type.

### Changed
- **enrichment:** `UnifiedPipeline` and `SummaryPipeline` never rewrite a summary whose receipts still hold (every entry's `text` at its offsets, every receipt naming the current body's hash), even with `force`; rerun `GroundedSummaryPipeline` with `force` to regenerate it. Once the summary is edited or the body changes, they treat it as an ordinary summary again. A summary either of them writes removes any old `receipts.summary` (and `receipts_version` when no receipts or facts remain), as §3.17 requires of whoever changes a summary. Without receipts, their behaviour is unchanged.
- **core:** `ReceiptSchema` now requires `url` to be an absolute `http` or `https` URL with no surrounding whitespace, and `read_at` to be an ISO 8601 date and time with `Z` or a `±hh:mm` offset (what `Date#toISOString()` returns). These are the values readers can turn into a link and a date; the web app already drops any other receipt. `receiptFor` returns null for other values. No 0.6.0 receipts are stored yet, so nothing in use changes.

### Documentation
- **Spec §3.17:** `receipts.summary` has an entry only for a sentence that has a receipt; an entry never has an empty `receipts` list, which matches the 0.6.0 schema. Consumers count backed sentences against `summary`, not against the entries, and ignore an entry whose `text` is no longer at its offsets. A receipt's `url` is an absolute `http` or `https` URL.

## [0.6.0] - 2026-12-23

Receipts (§3.17): an ACO can carry, for each summary sentence and fact, the exact passage of the source text it came from, which code rechecks without a model. Additive, apart from the stricter typing of three new keys (see Upgrade notes). Part of project Facts with receipts (LAB-1854, LAB-1857, LAB-1855).

### Security
- **Website:** new high advisories in `domutils` <=4.0.2 (GHSA-42h4-gpjh-8xhf and five related) reached the website build through `astro` → `svgo` 4.1.0 → `css-select` 6. A root override scoped to svgo pins `css-select` ^7.0.0, which resolves `domutils` 4.1.2. The built site is unchanged; the published packages never depended on it.

### Added
- **Receipts in the schema (§3.17).** `core` exports `ReceiptSchema`, `ReceiptsSchema`, `SummarySentenceReceiptsSchema` and `FactSchema`, and the ACO gains three optional fields: `receipts` (passages keyed by the field they back; `receipts.summary` has one entry per summary sentence with its offsets and text), `facts` (at most 12, each with one receipt) and `receipts_version`. A receipt is the exact substring of the source text with its offsets, the page URL, the read time, the extractor and the hash of the source text, so code can recheck it without a model. `summary` stays a plain string (LAB-1854).
- **`validateACO` warns when summary receipts no longer fit the summary**: the summary is missing, a sentence's text is no longer at its offsets (the summary was edited after the receipts were made), or sentences overlap. The object stays valid.
- Specification: section 3.17 Receipts in the ACO page, and a Receipts section in Enrichment & Provenance.
- **`snapQuote`, `receiptFor`, `verifyReceipt` and `isStatedIn` in `core`** (LAB-1857). `snapQuote(quote, source)` finds where a model's quote sits in the source text (5-gram vote, 3-gram for quotes under 5 words, at least 80% of the n-grams on one place, at least 3 words) and returns the source's own text and offsets, never the model's copy; a word dropped or added near the edges is recovered, and a quote that is, or snaps to, only the page title is rejected. Offsets are UTF-16 code units in the text as `computeContentHash` normalises it, so `verifyReceipt(receipt, source)` rechecks a receipt with no model call; it rejects a malformed receipt first (empty quote, offsets out of range). `indexSource` prepares one source for many quotes (it carries the text's `contentHash`), and `receiptFor(quote, { text, url, readAt, extractor? })` builds a receipt that passes `ReceiptSchema`, or null (including for a passage over 600 characters). Snapping tolerates a wrong word inside a long quote, so `isStatedIn(value, quote)` checks that a fact's value is in its quote. On the LAB-1848 experiment passages, every receipt is an exact substring of its page and verifies; the only passages the experiment accepted and this rejects are page titles. Scripts written without spaces (Chinese, Japanese, Thai) do not snap.
- **`EXTRACTOR_VERSION`, `FALLBACK_EXTRACTOR_VERSION` and `CORE_VERSION`** in `core`. Receipts carry the extractor version, `acp-core-extract/1`; it changes only when extraction output changes, not with every release, so stored receipts and caches stay comparable. Text a fetch fallback produced is stamped `acp-core-extract/1+fallback`.
- **A fallback fetcher for thin or blocked pages** (LAB-1855). `FetchBodyOptions.fallback(url)` (and `createACO({ url, fetchOptions: { fallback } })`) lets a caller fetch the page another way, a real browser for example, when the plain fetch is refused with HTTP 403, 429 or 999, or succeeds but extracts too thin. Its HTML goes through the same extraction, capped like a fetched response. The SSRF guard runs on the URL first and again on wherever the fallback says it ended up; a result from a rejected address is discarded. It is never called for redirect, DNS or other network failures; if it throws, the plain result stands. `FetchedPage.fetchedWith` says which path produced the page. `core` adds no browser dependency, and the fallback must block navigation to private addresses itself.

### Changed
- The default fetch user agent is `ACP-SDK/<core version>` instead of the stale `ACP-SDK/0.2`.
- `createACO` records which path produced a fetched body in `fetch_status.fetchedWith` (`"fetch"` or `"fallback"`), so `fetch_status` for a successful fetch is now `{ ok: true, fetchedWith: "fetch" }`. Code that compares the whole object needs the new key.

### Upgrade notes
- **`receipts`, `facts` and `receipts_version` are now typed.** An existing ACO that uses one of these keys for something else (for example `receipts: "see attachment"`) used to validate, because unknown keys pass through; it now fails validation on that key. Rename the key, or move the value under a key of your own.

## [0.5.0] - 2026-12-22

A minor release because it breaks compatibility: `core`, `enrichment` and `web` now require Node 22 or later, and consumers that use the exported Zod schemas with their own Zod 3 have to change code (see Upgrade notes). It clears every high and critical dependency advisory. Only `core`, `enrichment` and `web` are released from now on.

### Security
- **Website:** `astro` 7.3.8 → 7.5.3 and `@astrojs/starlight` 0.42.6 → 0.42.11 in `apps/website`. This clears the critical vite advisory (dev-server remote code execution, vite 8.3.4 → 8.4.5), the high undici advisories (undici 8.10.2 → 8.14.1, via unifont), and the zod advisory for the copies of zod nested under astro and `@astrojs/sitemap` (4.6.4/4.6.5 → 4.6.7). The built site is unchanged: the same files, and the same text, titles, meta tags, sitemap, redirects, `llms.txt`, `robots.txt` and Markdown pages (LAB-1852).
- **`core` and `enrichment` move to Zod 4** (`zod` ^3.24.0 → ^4.6.7). Zod 3.25.76 carries a high advisory (memory exhaustion while validating oversized constrained collections) that is fixed only in 4.6.6 and later (LAB-1852).
- **`enrichment` moves to `openai` 7** (^4.80.0 → ^7.80.0). openai 4.55 to 5.23 were flagged through their Zod 3 peer dependency. `OpenAIProvider` calls the same Chat Completions and Embeddings endpoints; the only code change is a type guard for the custom tool calls openai added in 5.0.

### Changed
- **Node 22 or later is required** for `core`, `enrichment` and `web` (`engines.node` `>=22.0.0`; `web` was `>=20.12.0`, the others `>=20.0.0`). Node 20 is end-of-life since April 2026, and openai 7 requires Node 22. CI tests Node 22 and 24.

### Unchanged
- `createACO`, `validateACO`, `parseAndValidateACO`, `ProviderRouter`, `UnifiedPipeline`, `BatchEnricher` and `estimateEnrichmentCost` keep their signatures, and every exported type except the four listed under Upgrade notes is structurally identical (157 of 161 exported types and signatures compared). The test suites pass without edits.
- Valid and invalid stay valid and invalid: 4,305 generated frontmatter variants across all nine source types get the same verdict and the same warnings as before, and the same error paths except one case: an empty array for a required string field (`id: []`) now reports two issues on that path instead of one.

### Removed
- The source of the deprecated `@atomic-content-protocol/cli` (`apps/cli`), `@atomic-content-protocol/mcp` (`packages/mcp`) and the shut-down hosted MCP server (`apps/server`) is removed from the repository; it stays in git history up to the `v0.4.0` tag. Nothing published changes: the deprecated 0.4.0 packages stay on npm and installable, and future releases cover `core`, `enrichment` and `web` only (LAB-1852).

### Upgrade notes
- **Node 22 or later.** npm warns on install under Node 20 (an error with `engine-strict`), and openai 7 is not supported there.
- **Exported schemas are Zod 4 schemas** (`ACOFrontmatterSchema`, `ACOEnvelopeSchema`, `ContainerFrontmatterSchema`, `CollectionFrontmatterSchema`, `AuthorSchema`, `TokenCountsSchema`, `RelationshipEdgeSchema`, `ProvenanceRecordSchema`, `ProvenanceMapSchema`, and `UnifiedOutputSchema` from `enrichment`). Calling their own methods (`.parse`, `.safeParse`, `.extend`) works as before. Embedding one in a schema built with your own Zod 3 (`z.array(RelationshipEdgeSchema)`), `z.infer` from Zod 3, and `zod-to-json-schema` on them no longer work: the first fails to compile and throws `def.type._parseSync is not a function` at runtime. Move to Zod 4 ^4.6.7, use `z.toJSONSchema` for JSON Schema, or use the exported TypeScript types (`ACOFrontmatter` and the rest, unchanged) instead of inferring from the schemas.
- **`parseAndValidateACO` returns Zod 4 `ZodError`s** in `errors`. `.issues` still works. The `.errors` alias is gone; `instanceof ZodError` against your own Zod 3 is false; issues no longer carry `received`; `invalid_enum_value` and `invalid_literal` are now `invalid_value`.
- **Validation messages read differently**, in `validateACO`'s `errors[].message` and in `ZodError` issues. Paths are unchanged. For example `Required` → `Invalid input: expected string, received undefined`; `Invalid enum value. Expected 'public' | …, received 'secret'` → `Invalid option: expected one of "public"|…`; `Number must be less than or equal to 1` → `Too big: expected number to be <=1`. Match on `path`, not on message text.
- **`OpenAIProvider`'s injected `client` option** is typed against openai 7. Code passing an openai 4 client instance there gets a type error.
- Zod 4 is tested against TypeScript 5.5 and later.

## [0.4.0] - 2026-12-22

A minor release because behaviour changes: extracted page text is entity-decoded (link ACO hashes move once), `content_hash` is verified, spec rules are reported as warnings, `web` serves ACOs only when asked, and `cli` and `mcp` are deprecated. All five packages move together so the release stays a single tag.

### Changed
- **`@atomic-content-protocol/web`: `serveTo` defaults to `"none"`.** AI user agents that do not ask for Markdown now get the HTML page, like everyone else. The ACO still goes to `GET /<path>.md` and to `Accept: text/markdown` requests. Serving bots something other than the page without being asked is the pattern Google and Bing treat as cloaking, so it is now opt-in: pass `serveTo: "ai"` (assistants and AI crawlers) or `"ai_user"` (assistants only) to keep the old behaviour.
- **`content_hash` is verified.** `parseAndValidateACO` and `acp validate` check `content_hash` against the body; a body edited after hashing is invalid (spec §3.5). `validateACO(frontmatter, body)` takes the body as a new optional second argument and checks the hash when it is given; called with frontmatter alone it behaves as before.
- **Spec rules reported as warnings.** `validateACO` and `parseAndValidateACO` return a new `warnings` list, and `acp validate` prints it (and includes it in `--json`) without failing: a missing companion field for the source type (`link` → `source_url`, `converted_pdf`/`converted_doc` → `source_file`, `converted_video` → `media`, `llm_capture` → `source_context`), `created`/`modified`/`expiration` that are not ISO 8601 with a timezone, more than 20 tags, and a summary over 500 characters. The tag and summary caps were hard schema errors although the spec calls them recommendations; `ACOFrontmatterSchema` no longer rejects them.
- The spec lists `uploaded_image` in §3.3, matching the schema.
- CI pack-checks `packages/web` too, and the check now fails when a package would publish broken files: a `main`, `types`, `bin` or `exports` target missing from the tarball, or a `files` entry that matches nothing (`scripts/check-pack.mjs`).
- **Extracted page text is now entity-decoded.** `fetchPageForUrl`, `fetchBodyForUrl` and `extractPageFromHtml` used to return body text with its HTML character references intact, and decoded only six named entities in the title and description. In 50 real pages fetched with 0.3.2, 36 page texts still carried `&quot;`, `&amp;`, `&#x27;`, `&nbsp;`, `&#8217;`, `&lt;`/`&gt;` and others, 5 titles kept entities, and summaries copied them (`Drill Surf &amp; Skate`). Body, title, description and the SPA fallback now go through one decoder covering decimal, hex and the HTML 4 named references (plus `&apos;`), applied once after tags are stripped: encoded markup such as `&lt;script&gt;` becomes the literal text `<script>` and is never parsed as HTML, and `&amp;lt;` stays `&lt;`. Unknown names are left as written.
- The root README leads with Atomic Content Objects and the maintained packages, shows each package's status, and no longer carries the token-savings table, the Claude Desktop config or the MCP and CLI quick start.

### Deprecated
- **`@atomic-content-protocol/cli` and `@atomic-content-protocol/mcp`** are deprecated as of the next release and will get no further updates. Few people use them. Use `@atomic-content-protocol/core` and `@atomic-content-protocol/enrichment` instead. Their code is unchanged and stays in this repository.
- **The hosted MCP server at `mcp.atomiccontentprotocol.org`** (`apps/server`) is being shut down.

### Upgrade notes
- Sites using `handleWithACP` without `serveTo` stop sending ACOs to AI user agents that do not request Markdown. Set `serveTo: "ai"` to keep serving them.
- An ACO whose body was edited by hand without recomputing `content_hash` now fails `parseAndValidateACO` and `acp validate`. Recompute it with `computeContentHash(body)`.
- **Behaviour change for link ACOs.** The same page now extracts to different text, so a link ACO re-created from a URL gets a different `content_hash` and slightly different `token_counts` than it did with 0.3.2. Anything that compares stored hashes of fetched pages will see them move once. Caches keyed on the URL are unaffected.
- **Literal angle brackets in text.** Encoded markup now comes out as literal characters, so extracted text can contain `<script>` as text. Treat it as text: escape it, or sanitize it, before rendering it as HTML or as Markdown with raw HTML enabled.

## [0.3.2] - 2026-10-22

`@atomic-content-protocol/core` and `@atomic-content-protocol/enrichment` carry the change. `mcp`, `web` and `cli` move with them so the release stays a single tag.

### Fixed
- **Thin text bodies were summarised from the title.** A body passed straight to `createACO({ body })` had no length gate (0.2.1 gated only *fetched* pages), so `UnifiedPipeline` sent a ten-character placeholder to the model together with its title and got back a confident two-sentence summary written from the title alone. Nineteen articles created with such a placeholder in one day each carried `token_counts.approximate: 3` and a fluent summary of nothing. `MODALITY_ENRICHMENT` now gates `text` and `document` on body length the way `video` already gates a transcript: a trimmed body under `MIN_BODY_LENGTH_FOR_ENRICHMENT` (50 characters) resolves to no summary, no tags or key entities and no language, and `UnifiedPipeline` no longer calls the model for classification alone, returning the input ACO untouched with `model: "skipped"` and no provenance. Conditional flags now gate their base flag instead of promoting it, so a conditional flag on a disabled field has no effect; `video` moves to base true plus conditional and resolves exactly as before. `createACO` also stops normalising the body twice before hashing (`computeContentHash` normalises itself); hashes are unchanged.

### Upgrade notes
- Callers that relied on title-only enrichment of an empty or placeholder body now get no `summary`, `tags`, `key_entities` or `language` from `UnifiedPipeline`. The ACO comes back unchanged and is enriched on the next run once it has a real body; `force: true` does not bypass the gate. Only inference is gated: `createACO` still computes `content_hash` and `token_counts` for a thin body, and a fetched URL is still reported as `EXTRACTION_TOO_THIN` as in 0.2.1.
- `getEnrichmentStrategy("manual", "")` now returns `summary: false, textEnrichment: false, language: false`. Code that read `MODALITY_ENRICHMENT` directly and treated a conditional flag as "enabled when there is a body" should call `getEnrichmentStrategy(sourceType, body)` instead, which has always been the supported entry point.

## [0.3.1] - 2026-10-10

`@atomic-content-protocol/web` is the only package with code changes. The others move with it, so the release stays a single tag.

### Changed
- **Stable ids without history.** A page with no previous manifest now gets a UUID v5 of its URL instead of a random id. Hosts that build from a fresh checkout every time, such as Vercel, keep each page's identity across deploys without storing anything. A page that already has an ACO keeps the id it had.

### Fixed
- `pagesFromDirectory` skips framework internals: any path with a `_`-prefixed segment, such as the `/_not-found.html` that Next.js writes into `.next/server/app`.

## [0.3.0] - 2026-10-10

### Added
- **`@atomic-content-protocol/web`**, a new package: ACP for any website. Every page becomes an ACO at build time, an edge handler serves it to agents, and every agent visit is measured.
  - `/build` (Node): `buildSiteACOs`, `pagesFromDirectory` and `pagesFromSitemap`, plus an `acp-web build` CLI.
    - Pages become ACOs the way card ACOs are made: `createACO`, `status: final`, `agent_accessible: true`, `source_url`, UnifiedPipeline enrichment. They are written with `serializeACO`.
    - A page keeps its `id` and `created` across rebuilds. Only pages whose title, description or text changed are re-enriched, and ACOs of pages that are gone are removed.
    - `/.well-known/acp.json` records every page's token cost as HTML and as ACO.
  - `/worker` (no dependencies, any Fetch runtime): `handleWithACP`.
    - `.md` URLs, `Accept: text/markdown` and AI agents get the ACO. Search crawlers and people always get the page.
    - Every HTML page carries `Link: rel="alternate" type="text/markdown"`.
    - An HTML fallback is never served as an ACO.
  - `posthogSink` sends `bot_fetch` events in Stacklist's `bot_class` taxonomy, adding `served_format`, `acp_reason`, `aco_available` and tokens.
- `extractPageFromHtml` in core: the extraction half of `fetchPageForUrl`, for HTML the caller already has.

### Changed
- `fetchPageForUrl` now delegates to `extractPageFromHtml`. Behaviour is unchanged.

### Security
- `@modelcontextprotocol/sdk` → 1.32.1 (GHSA-6qxp-vccf-f47h) and `axios` → 1.20.0 via `posthog-node` (eleven high-severity advisories). These are lockfile updates within existing ranges. `npm audit --omit=dev --audit-level=high` is clean.

## [0.2.1] - 2026-09-14

Fixes for HTML text extraction. `@atomic-content-protocol/core` is the only package with code changes; the others move with it so the release stays a single tag.

The trigger was a saved card whose ACO described a meal-replacement powder rather than the treadmill buying guide it was attached to. The model had not confabulated — it summarised, accurately, the 216 characters of unrelated promotional text the extractor handed it.

### Upgrade notes
- A fetched page that extracts to less than 400 characters, or to nothing but its own title, is now reported as `fetch_status: { ok: false, permanent: true, networkCode: "EXTRACTION_TOO_THIN" }` rather than enriched. A 200 response is not the same as a usable page, and a confident ACO about a fragment is worse than no ACO. Callers already branching on `fetch_status` need no change. Only *fetched* bodies are gated; a short body passed to `createACO({ body })` is untouched.
- `createACO({ url })` now calls `fetchPageForUrl` internally so the page's own `<title>` is available to that check. No signature change.
- New exports: `isExtractionTooThin`, `MIN_FETCHED_BODY_CHARS`.
- Expect more text per page and different text on some pages. Any cached `content_hash` derived from a previous extraction of the same URL will no longer match.

### Fixed
- **Extraction cap applied to the wrong input (regression in 0.2.0).** The raw HTML was truncated to 300 KB and stripped afterwards, so any page front-loading large inline assets lost its article entirely. A page carrying 276 KB of inline CSS before its content extracted to nothing but the `<title>` — 50 characters instead of 28,670. Stripping now happens first and the bound applies to the stripped result. 0.1.x had no cap, so this was silent content loss introduced by hardening work. Three of eight sampled pages exceed 300 KB.
- **Unclosed tags discarded the rest of the document.** One unterminated `<style>` threw away everything after it. The stray opener is now dropped and scanning continues, with the missing close latched so the unclosed path cannot go quadratic.
- **Zone selection took the first `<article>`, not the largest.** Content sites mark related-post teasers up as `<article>`; on the page above all four were teasers and the real content sat outside every one. Selection now takes the largest top-level candidate and tracks nesting so an inner `</article>` cannot terminate its parent.
- **`<main>` outranked the `<article>` it wraps.** Preferring whichever held more text chose `<main>` by a rounding margin and put an icon-font sprite ahead of the article. Since only the first few thousand characters reach the model, leading chrome displaces the content. Precedence is now article, then main, then body, each still required to clear a share-of-page floor.
- **Quadratic scan in zone selection.** Recomputing both the opener and closer search on every pass meant a page of near-miss openers such as `<articlez` repeated rescanned the whole remainder on each of ~40,000 iterations: 5,627 ms of CPU for one 300 KB page, against a 50 ms baseline. Now 7 ms. Found by ensemble review.
- **Commented-out markup corrupted nesting.** `<!-- <article> -->` counted as a real opener, so depth never returned to zero and selection returned the remainder of the document, including text the page had hidden in a comment. Comments are stripped before zone selection.
- **A truncated trailing article lost to a smaller completed teaser** when the real article's closing tag fell past the cap.
- **The title-repetition check could not fire.** A single-occurrence string replace left a repeated title above the floor, and the title passed in was undefined for the common `createACO({ url })` call.

### Testing
378 tests in core, 18 new. The extraction tests assert on extracted *content* and the performance tests assert a wall-clock bound: the previous suite proved this extractor was fast on adversarial input and never that it returned the right text, which is what let these ship. Verified live against 20 real saved URLs.

## [0.2.0] - 2026-09-14

All four packages move to 0.2.0 together. Highlights: the storage layer and both public HTTP surfaces are hardened against path traversal and SSRF, enrichment records truthful provenance and never overwrites human-authored fields, vector search works end to end, quality tiers select current models, and every workspace has a test suite (core 347, enrichment 163, mcp 15, server 30, cli 18).

### Upgrade notes
- Enrichment idempotency changed: fields with existing values are no longer overwritten unless `force` is passed. Pass `force: true` to reproduce the old behaviour.
- `enrich_url` / hosted server: `http://` URLs and redirecting URLs are refused by design.
- OpenAI default model is `gpt-5.6-luna`; Anthropic default stays `claude-haiku-4-5`. Set `quality` to change tiers.
- Cost estimates roughly quadrupled for Haiku 4.5 because the previous price table was wrong; actual spend is unchanged.
- `CircuitBreaker.execute` callbacks now receive an `AbortSignal`; `CostEstimate` gained `cost` and `model`.
- Known gaps carried to 0.3: browser-safe subpath export for core schemas; optional peer dependencies for the AI SDKs; spec-conditional field requirements as validation warnings.

### Security
- **server:** Rate limiting now keys on a stable client address taken from the platform's own header (`CLIENT_IP_HEADERS`, default `x-envoy-external-address,cf-connecting-ip,true-client-ip,x-real-ip`) instead of `req.ip`. With `trust proxy: N`, Express skips N hops from the right of `X-Forwarded-For`, so a chain of `client, edge1, edge2` resolved to an internal address that varied per request — every request received a fresh bucket and the hourly limit was never enforced in production. The daily spend cap was unaffected (it is process-global, not keyed by client).
- **core / website:** URL fetching now follows redirects (up to 5 hops) instead of refusing them, with **every hop** re-validated against the full SSRF guard — scheme, blocked hosts, literal IP ranges and DNS resolution. Refusing redirects was equally safe but rejected ordinary URLs (moved pages, `www.` and trailing-slash canonicalisation, `http`→`https`); an open redirector still cannot reach a private address or downgrade the scheme. `FetchedPage.url` is the final URL, so `source_url` records where the content actually came from.
- **core:** `serializeACO` no longer routes the body through gray-matter's `stringify`, which parsed the body as a frontmatter document: a body beginning with `---` could inject keys such as `visibility: public` into the saved frontmatter or lose its first paragraph. Files are now assembled directly; the body is written verbatim. (Present since 0.1.)
- **core:** HTML text/metadata extraction in `fetchPageForUrl` is linear-time (single-pass tag scans, bounded-length patterns, 300 KB cap). The previous regexes were quadratic on adversarial pages (tens of seconds to minutes of CPU per request), which made the hosted server's `enrich_url` a CPU DoS vector.
- **core:** IPv6 SSRF checks also cover IPv4-compatible (`::a.b.c.d`), 6to4 (`2002::/16`), Teredo (`2001::/32`), discard (`100::/64`) and local-use NAT64 (`64:ff9b:1::/48`) ranges.
- **website:** The playground keeps the user's Anthropic key in `sessionStorage` (cleared when the tab closes) instead of `localStorage`, and says so in the UI.
- **core:** `FilesystemAdapter` now validates every object id against a strict allowlist before building a path. Previously an id such as `../escaped` (which can arrive from untrusted frontmatter) wrote and read files outside the vault.
- **core:** `fetchBodyForUrl` SSRF guard now covers the full set of non-public ranges (0/8, 100.64/10, 127/8, 169.254/16, RFC 1918, 192.0.0/24, TEST-NETs, 224/4, 240/4, `::`, `::1`, IPv4-mapped, NAT64, fc00::/7, fe80::/10, ff00::/8), refuses embedded credentials and single-label hostnames, and resolves hostnames before fetching so a public name pointing at a private IP is rejected. The 10 MB response cap is now enforced on the byte stream, not only on `Content-Length`.
- **server:** `enrich_url` and batch URL items use core's SSRF-guarded `fetchPageForUrl` (HTTPS only, full private-range and DNS checks, no redirects, streamed 10 MB cap). The previous fetcher followed redirects to any address and buffered unbounded bodies.
- **server:** Optional bearer auth (`MCP_API_KEYS`), optional daily spend cap (`DAILY_COST_CAP_USD`, returns `BUDGET_EXCEEDED`), CORS restricted to `CORS_ORIGINS` (non-browser MCP clients unaffected), upstream provider error text no longer echoed to clients.
- **server:** Rate limit is weighted (a batch of N items costs N units), the MCP handshake is free, the key store is bounded (oldest-evicted), and a `Retry-After` header accompanies 429s.
- **server (hosted MCP):** `trust proxy` is now set (configurable via `TRUST_PROXY`, default 1 hop). Behind Railway every client previously shared the proxy's IP and therefore one global rate-limit bucket.
- **website:** `/api/fetch-url` is no longer an open, edge-cached proxy: HTTPS only, private/loopback/link-local/NAT64 literals refused (DNS-resolution checks are not available at the edge), no redirects, text-only, 1 MB streamed cap, browser callers must be same-origin or allow-listed, `Cache-Control: private, no-store`, upstream failures reported as 502 with the upstream status. Non-browser callers can still relay public HTTPS text through it; rate limiting belongs in Vercel's WAF. The playground no longer falls back to third-party CORS proxies (which received every URL and page body).
- New export `isBlockedAddress()` so other layers can reuse the same range checks.

### Fixed
- **core:** A hand-edited index with unsafe keys or malformed entries is rebuilt instead of making `listACOs`/`queryACOs` throw; rebuild keys entries by file name and skips files whose frontmatter id disagrees (no phantom entries). Reads (`getACO`, `getContainer`, `getCollection`) return `null` for malformed ids as in 0.1; writes still throw. `listContainers`/`listCollections` skip unparseable files. Non-JSON frontmatter values (e.g. `Date`) raise a `ValidationError` instead of a raw js-yaml error. `language` accepts `null`.
- **enrichment:** `UnifiedPipeline` follows the same empty-value rule as the single-field pipelines: empty tags/summary/entities from the model are not written and get no provenance, and an ACO that ends up unchanged is returned untouched (no `provenance: {}` write). `parseUnifiedOutput` coerces per element — one bad tag or entity costs one element, not the whole (already paid) response.
- **enrichment:** `ProviderRouter` no longer leaks one abort listener per call on a shared caller signal (uses `AbortSignal.any` where available); `OllamaProvider` clears its timeout timer after each request so processes exit promptly; OpenAI reasoning models get a floored completion budget and `reasoning_effort: "low"` so short-budget pipelines (classification, tags) return content; `fromConfig` rejects an unknown `quality` with a clear error.
- **cli:** `enrich-batch --pipelines embed` now persists the vectors (`BatchEnricher.enrichMany` returns `embeddings`; `enrichOneDetailed` added). Previously the provenance marker was written but the vector was dropped, so vector search never had data.
- **cli:** A command that failed while a spinner was running left the process hanging and erased the error. Spinners are tracked and stopped before the error is printed; commander usage errors exit 2 as documented; non-interactive `enrich`/`enrich-batch` without `--yes` now abort instead of spending.
- **cli:** `enrich-batch` budgets and reports only ACOs that actually need work (`skipped` count); `search --limit`/`--status` are validated.
- **mcp:** `enrich_aco` / `enrich_batch` skip the `embed` pipeline (with a `warning`) when the storage adapter has no `putEmbedding`, instead of running it and losing the vector while marking the ACO as embedded. Pipeline registry (`PIPELINE_NAMES`, `needsPipeline`, `buildPipeline`) now lives in `@atomic-content-protocol/enrichment` and is shared by mcp and cli.
- **server:** The token-savings message no longer claims a 0% saving with an `Infinity` break-even for content shorter than its own frontmatter; it says enrichment adds structure rather than saving tokens.
- **server:** Unmapped body-parser errors (e.g. `Content-Encoding: br`) return JSON instead of Express's HTML stack trace; failed bearer attempts are metered per IP and compared in constant time; the server refuses to start without a provider key; a provider 401/403 maps to `PROVIDER_AUTH` (not retryable); body limit accounts for 4-byte UTF-8; `TRUST_PROXY=true` logs a spoofing warning; core `ValidationError`s from `createACO` map to `INVALID_INPUT`.
- **deploy:** Railway build command is now `npm install --include=dev && npx turbo build --filter=acp-server`, which survives both failure modes seen in practice: `npm ci` cannot be used because it deletes `node_modules` and Nixpacks mounts its cache at `node_modules/.cache` (`EBUSY`), and a plain install cannot be used because Railway sets npm's `production` config, which strips TypeScript, turbo and `@types/*` so `tsc` fails with `TS7016`. `--include=dev` is the only flag that overrides that config (`--omit=` does not). A `nixpacksPlan.phases.install` override is valid per Railway's schema but had no effect, so the build command is self-sufficient. Verified by replaying the platform's exact sequence from a clean checkout under `NPM_CONFIG_PRODUCTION=true`.
- **core:** Concurrent `putACO` / `deleteACO` calls no longer corrupt `.acp/index.json`. All writes are atomic (temp file + rename) and serialised behind a per-adapter lock. A corrupt or foreign index is rebuilt automatically instead of throwing.
- **core:** `token_counts.cl100k` was actually computed with the `o200k_base` encoding (GPT-4o). It now uses `cl100k_base` as documented, and the encoder is created once per process instead of per call.
- **core:** Network errors from Node's `fetch` carry their errno on `error.cause`; the SDK read the top-level `code` and therefore marked every DNS failure as retryable. `FetchError.networkCode` and `permanent` are now populated correctly.
- **core:** `deleteACO` removes the object's embedding; `findSimilar` skips vectors whose dimensions do not match the query instead of returning `NaN` scores; `putEmbedding` rejects empty or non-finite vectors.
- **core:** ACOs without a `status` are indexed as `draft` (the spec default) so `queryACOs({ status: ["draft"] })` matches them.
- **enrichment:** Provenance recorded the router's *primary* model even when a fallback provider answered (e.g. said `claude-haiku-4-5` after falling back to OpenAI). Every pipeline now records the model that actually produced the field.
- **enrichment:** `EmbedPipeline` provenance recorded the chat model instead of the embedding model.
- **enrichment:** Claude Haiku 4.5 was priced at Claude 3 Haiku rates ($0.25 / $1.25 per MTok). Correct list price is $1.00 / $5.00, so every estimate and the README's "~$0.002 per object" were roughly 4x too low.

### Changed
- **repo:** `vitest` 3 → 5 in every workspace (closes the remaining moderate audit findings).
- **cli:** Every failure now prints one clean line and a meaningful exit code (1 runtime, 2 usage, 3 invalid ACOs, 4 no provider) instead of an unhandled-rejection stack trace; `ACP_DEBUG=1` shows the stack. Uses `parseAsync` with a top-level catch.
- **cli:** `--max-cost` is enforced *before* spending: ACOs are estimated up front, only those that fit the budget are sent to a provider, the rest are reported as deferred. Previously every ACO was enriched and the flag only stopped *saving*.
- **cli:** Vault resolution walks up from the current directory to the nearest `.acp/config.json` (like git) and every command accepts `--vault <path>`. `vault_path` in the config is relative to the config file, so vaults can be moved or committed. Config is validated (unknown keys, bad values) instead of silently falling back to defaults.
- **cli:** Prompts (author, confirmations) only run when stdin and stderr are TTYs; in CI or pipes they no longer hang.
- **cli:** `--source-type` and `--pipelines` are validated; `create` gains `--url` (guarded fetch via core) and `--json`; `validate` accepts a single `.md` file and `--json`; `enrich` and `enrich-batch` accept the `embed` pipeline (vector persisted to the vault), `--json`, and stamp the ACP §3.13 `tool` id in provenance (single `enrich` previously did not); `enrich-batch` gains `--concurrency`. `init` gains `--yes`, `--author-*`, `--force`, refuses to clobber an existing vault, and writes current model presets (no more `gpt-4o-mini`). Version is read from `package.json`.
- **cli:** README documents the real arguments (`serve` and `stats` take no positional path; `enrich` takes an id) and exit codes.
- **core:** `AuthorSchema` and `TokenCountsSchema` live once in `schema/common.schema.ts` (exported) instead of being copy-pasted into the ACO, Container and Collection schemas.
- **core:** `parseACO` / `serializeACO` share one YAML engine. Files always end with exactly one newline and `parseACO` strips exactly that one, so `parseACO(serializeACO(fm, body)).body === body` (previously bodies gained a trailing `\n` per cycle). `content_hash` is unaffected (it already trimmed).
- **core:** `ValidatedParseResult` is a discriminated union: `valid: true` narrows `frontmatter` to `ACOFrontmatter`.
- **core:** One export surface — `index.ts` re-exports `utils/index.ts` instead of hand-picking (which had drifted). Removed the unused `ACOParseResult` type and stale generation-era comments.
- **core:** `sideEffects: false` for bundlers; `@types/uuid` dropped (uuid ships types); `npm run lint` now type-checks the test files too.
- **core:** New `fetchPageForUrl()` returns text plus `title`, `ogImage`, `description`; `fetchBodyForUrl()` is a thin wrapper.
- **docs:** Core README quick start compiles (`createACO` is async, `serializeACO(frontmatter, body)`); the root README no longer claims core runs in browsers — it uses `node:fs`/`node:crypto`/`node:dns`.
- **enrichment:** Idempotency now follows the spec's authorship rule. A field that already holds a non-empty value is left alone unless `force` is set — a value without a provenance record is treated as human-authored and is never overwritten implicitly. Empty values (`""`, `[]`, missing) are (re)generated. Applies to every pipeline. Previously human-written tags/summaries without provenance were silently replaced.
- **enrichment:** When a pipeline cannot extract a usable value it now returns the ACO unchanged and writes **no** provenance record, so the next run retries. Previously tag/entity pipelines wrote `[]` plus provenance, which made the field skip forever.
- **enrichment:** `CircuitBreaker` HALF_OPEN admits exactly one probe; concurrent callers get a `CircuitOpenError` without executing. A failed probe re-opens immediately. The request timeout now aborts the underlying HTTP call via `AbortSignal` (`CircuitTimeoutError`) instead of leaving it running. `execute(fn)` passes the signal to `fn`.
- **enrichment:** `ProviderRouter` forwards the breaker signal to providers, reports bypassed providers via `onProviderSkipped`, exposes `providers` (name/model/state) and `embeddingModel`, and `embedWithMeta` returns the embedding model rather than the chat model.
- **enrichment:** `ClassificationPipeline` classifies image/video ACOs deterministically from their source type without an LLM call.
- **enrichment:** Single-field pipelines share a `SingleFieldPipeline` base class (exported) and a fence/prose-tolerant `extractJsonArray()`.
- **enrichment:** OpenAI default model is now `gpt-5.6-luna` (was the two-generations-old `gpt-4o-mini`). Anthropic default stays `claude-haiku-4-5`.
- **enrichment:** Anthropic structured output uses `output_config.format` (JSON-schema constrained decoding) instead of forced tool use, so it works uniformly across Haiku 4.5, Sonnet 5 and Opus 5. Sampling parameters are omitted for models that reject them (Claude 5 family, Claude 4.7+).
- **enrichment:** OpenAI requests use `max_completion_tokens` and omit `temperature` for reasoning models (gpt-5.x, o-series), which reject it.
- **enrichment:** Ollama structured output passes the JSON schema as `format` (constrained decoding) and every Ollama request has a 120 s timeout.
- **enrichment:** Cost estimates count only the body actually sent to the model (≈4 000 chars) instead of the whole document.
- **mcp:** Each `ACPMCPServer` owns its own `ToolRegistry` and one shared, lazily-built enrichment provider (circuit-breaker state persists across calls). The module-level `registerTool`/`getAllTools`/… functions still work but are deprecated. New public `listTools()`, `callTool()`, `toolNames`, `close()`.
- **mcp:** `EnrichmentConfig` accepts `provider` (bring your own `IEnrichmentProvider`) and `routerOptions` in addition to `providers`.
- **mcp:** `update_aco` accepts `relationships` (validated against the core edge schema) and `body` (content_hash and token_counts recomputed); `detect_relationships` now points at it correctly.
- **mcp:** `find_similar` and `detect_relationships` no longer stop at 500 ACOs; they page through the whole vault. Cosine scores are calibrated (0.5 → 0, 1.0 → 1) so unrelated documents no longer pass as "high semantic similarity"; `detect_relationships` embeds the source once and reads stored vectors instead of embedding every candidate on every call.
- **mcp:** `enrich_aco` / `enrich_batch` accept the `embed` pipeline and persist the vector via `storage.putEmbedding`, so vector search can actually return results. Skip logic mirrors the pipelines' idempotency rule (`needsPipeline`) and is identical for single and batch. `enrich_batch` gains `concurrency` and reports `skipped` / `missing`.
- **mcp:** `list_acos` applies sort order and pagination after filters (previously ignored `sortBy`/`order` whenever a filter was set) and reports `total` for filtered queries.
- **mcp:** `delete_aco` returns an error for unknown ids instead of `deleted: true`; unknown tools return a JSON-RPC method-not-found error; `$schema` is stripped from `inputSchema`; source-type enums come from core instead of hand-copied lists; server name/version default to the package's.
- **server:** Refactored into `config.ts` (validated env), `app.ts` (Express factory with injectable router), `EnrichmentService` (tool dispatch), `RateLimiter` / `SpendGuard`. Fresh MCP server/transport per request are now closed when the response ends. Tool failures set `isError: true`; unknown tools return a JSON-RPC method-not-found error; `$schema` is stripped from `inputSchema`. `express.json` limit sized for a full batch (previously 100 KB, smaller than one legal batch). Health reports version from `package.json`, provider flags, tier, auth and cap. PostHog shutdown is awaited on SIGTERM so buffered events are not lost; batch analytics record total cost, not the first item's. `ENRICHMENT_QUALITY` selects the model tier. Enrichment timeout is enforced by the router's circuit breaker (which aborts the HTTP request) instead of a race that left the call running.

### Added
- **cli:** First test suite — unit tests for config discovery/validation, budget planning and pipeline parsing, plus an end-to-end test that drives the built binary (`init` → `create` → `validate` → `search` → `stats`, error paths and exit codes).
- **core:** Tests for `serializeACO` round-trip fidelity, the shared YAML engine, `getRelatedACOs` graph traversal (depth, cycles, rel-type filter, external targets, ordering) and the shared schema fragments.
- **enrichment:** `BatchEnricher.enrichMany(acos, { concurrency })` — bounded parallelism (default 1, unchanged behaviour). Results keep input order; `errors[]` now carries the input `index`.
- **enrichment:** `completeWithModel` / `structuredCompleteWithModel` / `embedWithModel` helpers and optional `*WithMeta` provider methods.
- **enrichment:** Quality tiers. `ProviderRouter.fromConfig({ quality: "fast" | "balanced" | "best", ... })` picks default models per provider (`fast` → Claude Haiku 4.5 / GPT-5.6 Luna, `balanced` → Claude Sonnet 5 / GPT-5.6 Terra, `best` → Claude Opus 5 / GPT-5.6 Sol). Default `fast`; an explicit `model` still wins. Exposed as `MODEL_PRESETS`, `MODEL_PRICING`, `pricingFor()`.
- **enrichment:** `UnifiedOutputSchema` / `parseUnifiedOutput()` — Zod validation and normalisation of model output (tags lower-cased, de-duplicated, ≤ 20; summary ≤ 500 chars; entity types/confidence sanitised; language as ISO 639-1 or null). `UnifiedPipeline` runs every response through it before touching frontmatter.
- **enrichment:** `CompletionOptions.signal` (AbortSignal) is forwarded to every provider request; `embeddingModel` is configurable and exposed on OpenAI and Ollama providers; providers accept an injected client/fetch for testing.
- **enrichment:** `estimateEnrichmentCost(content, depth, { model | quality })` returns `cost` and `model` for the headline model and prices all six preset models in `estimatedCost`.
- **mcp:** First test suite — 14 integration tests over a temp filesystem vault with a fake provider (registry isolation, CRUD round trip incl. relationships, sort-after-filter, idempotent enrichment, embed → find_similar → detect_relationships, overlap fallbacks, batch accounting).
- **server:** First test suite (rate limiter, spend guard, config, HTTP integration against a fake provider: weights, CORS, auth, 413/400, SSRF refusals, batch errors, budget cap).

## [0.1.0] - 2026-04-16

### Added

#### @atomic-content-protocol/core
- Zod schemas for ACO, Container, and Collection (ported from ACP spec v0.4)
- Parse/serialize with gray-matter + js-yaml JSON_SCHEMA for lossless round-trips
- FilesystemAdapter with `.acp/index.json` cache and vector embedding storage
- Graph traversal for relationship edges (BFS with depth control)
- `createACO()`, `validateACO()`, `migrate()` convenience functions
- UUID v7 generation, SHA-256 content hashing with `normalizeBody()`
- Approximate and cl100k (tiktoken) token counting
- 130 unit tests

#### @atomic-content-protocol/enrichment
- Three LLM providers: Anthropic, OpenAI, Ollama (local)
- ProviderRouter with CircuitBreaker fallback chain
- Six enrichment pipelines: Tag, Summary, Entity, Classification, Unified (single-call), Embed
- BatchEnricher with series processing and progress callbacks
- Cost estimation with `estimateEnrichmentCost()`
- Idempotency: skip fields with existing provenance unless force=true
- 52 unit tests

#### @atomic-content-protocol/mcp
- 15 MCP tools: CRUD (5), Containers (3), Enrichment (3), Search (2), Vault (2)
- ACPMCPServer class with StdIO transport
- Tool handler pattern with Zod validation

#### @atomic-content-protocol/cli
- 8 commands: init, create, validate, enrich, enrich-batch, search, serve, stats
- Smart author resolution (CLI flags → config → git → prompt → unknown)
- Cost preview with confirmation prompts and --max-cost flag

#### Spec Website
- 13-page Astro + Starlight site at atomiccontentprotocol.org
- Interactive playground with live browser-side enrichment
- Token savings benchmark with real measured results (67% fewer tokens)
- Favicon and OG images designed in Figma

#### Hosted MCP Server
- Stateless HTTP MCP server for mcp.atomiccontentprotocol.org
- 3 enrichment tools: enrich_content, enrich_url, enrich_batch
- 50 requests/hour rate limiting per IP
- PostHog analytics for usage tracking
