# Grounding experiment: summaries and facts with receipts

Can a model-written summary or fact carry the passage it came from, in a form a program can recheck against the page? This folder holds the four rounds that answered that question in December 2026 (Linear LAB-1848). It is the evidence behind the "facts and summaries with receipts" direction.

A **receipt** is a verbatim passage from the source page. A program verifies it with no model: the passage is either on the page or it is not.

## What was measured

50 public Stacklist link cards that already had a summary, taken from public stacks across the stack sitemaps (at most 3 per stack). Each card's source page was fetched with `fetchPageForUrl` from `@atomic-content-protocol/core` 0.3.2. Seven pages returned a shell instead of the real page (Google Maps short links, an Instagram login wall) and were set aside, leaving 43. Every model call used the production enrichment model, Claude Haiku 4.5, through `ProviderRouter` (`quality: "fast"`). Each round cost under $1.

In every round, code checked each quote or passage against the page text; a person read a seeded sample of 20 to judge whether it actually supports the statement.

| Round | Script | Method | Hand check | Result |
|---|---|---|---|---|
| 1 | `run.mjs`, then `rescore.py` | Write the summary, then find one quote per sentence | 17 sentences | About 6 supported. Quotes existed but backed one claim in a sentence that made three to six. |
| 2 | `run2.mjs`, `classify2.mjs` | Up to 4 quotes per sentence; "state only what you can quote"; quotes snapped to the page in code | 20 sentences | 16 supported or nearly. List items and small inferences slipped through. |
| 3 | `run3.mjs`, `names3.mjs` | Pick 4 to 8 passages first, then write the summary from only those | 20 sentences | 20 backed, 17 read cleanly. 193 of 198 names and numbers trace to the picked passages; the other 5 are checker artifacts. |
| 4 | `run4.mjs`, `classify4.mjs`, `numbers4.mjs` | Extract up to 12 facts per page, each with its passage | 20 random facts | 19 correct, 1 partial. 173 of 180 facts with a number have every number in their own passage; none was invented. |

Two findings make the check work:

1. **Code must snap each quote to the page.** About 1 in 5 quotes a model copies drifts from the original (dropped or joined words). `snap()` in the round 2 to 4 scripts finds the exact span, or rejects the quote.
2. **Write from passages chosen first** (round 3), not quotes found afterwards (rounds 1 and 2).

What the check cannot prove: whether a sentence's wording means what its passage says. Three of 20 round-3 sentences were accurate but framed badly (a dropped brand name, two unrelated facts joined). A passage can also prove a number but not what it is about, when the subject's name sits in a nearby heading.

The rounds also surfaced two SDK defects, fixed in 0.4.0: page text kept HTML entities such as `&amp;` (36 of 50 pages), and published summaries copied them.

## In the SDK

Rounds 3 and 4 ship in `@atomic-content-protocol/enrichment` 0.7.0 as `GroundedSummaryPipeline` (`groundedSummary`) and `FactsPipeline` (`extractFacts`), with core's `snapQuote`, `receiptFor` and `verifyReceipt` in place of this folder's `snap()`. `sdk.mjs` runs the same sample through them and rechecks every receipt with `verifyReceipt`. The round scripts stay as they were run, so their results can be reproduced.

## Running it

Outputs go to `out/`, which is git-ignored. Nothing in this folder contains page text or card data; `collect.mjs` rebuilds the sample from live public pages, so results will differ as pages change.

```bash
npx turbo build --filter='@atomic-content-protocol/*'   # the scripts import ../../packages/*/dist
node examples/grounding/collect.mjs                       # no key needed: picks the cards, fetches the pages
node --env-file=<a .env with ANTHROPIC_API_KEY> examples/grounding/run.mjs    # round 1
python3 -I examples/grounding/rescore.py examples/grounding/out              # round 1 rescored (entities decoded, shells set aside)
node --env-file=<...> examples/grounding/run2.mjs && node examples/grounding/classify2.mjs
node --env-file=<...> examples/grounding/run3.mjs && node examples/grounding/names3.mjs
node --env-file=<...> examples/grounding/run4.mjs && node examples/grounding/classify4.mjs && node examples/grounding/numbers4.mjs
node --env-file=<...> examples/grounding/sdk.mjs     # rounds 3 and 4 through the 0.7.0 pipelines
```

Each round writes `results*.json`, a `report*.md` and a `spotcheck*.md` with the seeded 20 statements for the hand check. The scripts never print the API key.
