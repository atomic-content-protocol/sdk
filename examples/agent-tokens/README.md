# Agent token benchmark: raw HTML, plain markdown, facts-first

Does an agent that reads facts with receipts first use fewer tokens than one that reads the page, and does it still answer correctly? This folder holds the harness and the method (Linear LAB-1896). The results of the one paid run are below.

The pages belong to a client. Questions, expected answers, pages and per-question results stay in a private data folder, and the harness refuses a data folder inside this repo. Only code, this method and the totals for "the demo client" are committed.

## Arms

The same questions, model (`claude-haiku-5-5`, effort `medium`), instructions and answer format in every arm.

| Arm | What the model is shown |
|---|---|
| `html` | The raw HTML of the picked pages, one page at a time |
| `markdown` | The same pages as markdown, one page at a time. The baseline: a site can serve this without ACP |
| `facts` | The summaries and facts of all picked pages, each fact with its passage, then, only if the model says the answer is not there, the same pages as markdown, one at a time |
| `text` (optional, `--with-text`) | The SDK's own plain-text extraction, one page at a time |

- **Page picking** is BM25 over each page's address, title and extracted text, top 3. It never looks at facts or summaries, and every arm gets the same pages in the same order.
- **Steps.** The model answers, or says the material does not state the answer and is shown the next piece. The conversation grows, so earlier pieces are sent and billed again. All calls count, including the ones that found nothing. Prompt caching is off; with it, later steps would cost less in every arm.
- **Facts** are the client's existing fact sheet. Receipts are shown as the quoted passage; offsets and hashes are left out, because a model does not need them. **Summaries** are written by `groundedSummary` at the start of the paid run. What the facts and summaries cost to make is reported next to the results, not hidden in the arm.

## Questions

50, in three groups that are always reported separately:

| Group | Questions | Why it is there |
|---|---:|---|
| `sheet` | 24 | The answer is in the fact sheet. This group favours the facts arm by design |
| `page` | 20 | The answer is on a page but in no fact. Here facts-first pays for the facts and then reads the page too |
| `none` | 6 | No page answers it. The right reply is "not stated" |

The first two groups come from a seeded random draw, over the distinct facts and over the page sentences no fact quotes. A draw was skipped when it had no single short answer, repeated an earlier one, or the site contradicts itself. Before any call, code checks that each expected answer is stated in its passage, that the passage is in the HTML, markdown and text of its page, that the group is right, and that every fact receipt verifies.

## Grading

No model grades anything.

- **Right**: the answer states the expected value (`isStatedIn`), or the model said "not stated" for a `none` question.
- **Wrong**: the model did not find an answer that exists, or its reply was unreadable.
- **For a person**: everything else, such as an answer worded another way, a long answer, or any answer to a `none` question. These are printed with the question, expected answer and quote, and count as not right until someone decides.
- **Quote verified**: the quote is found in the visible text of the page the model named (`receiptFor`, then `verifyReceipt`). Markup copied with the quote is removed first, in every arm. "Quote states the answer" also needs the expected value inside the quote.

## The claim rule, fixed before the run

Facts-first may be called cheaper than markdown only if, in every group, it is at most one right answer behind markdown, and on `sheet` questions it used at most 80% of markdown's tokens. The sentence must carry the token share of the other two groups. Otherwise the harness prints "No claim".

## Results

One run on 2027-01-01: 45 pages of the demo client, 50 questions, 200 answers, $1.14 in total ($0.02 of it for the summaries). Making the fact sheet had cost $0.04 before.

Mean input tokens per question, with right answers in brackets:

| Group | `html` | `markdown` | `facts` | `text` |
|---|---:|---:|---:|---:|
| `sheet` (24) | 92,437 (22) | 22,588 (22) | 6,657 (22) | 5,798 (22) |
| `page` (20) | 40,627 (20) | 10,360 (20) | 10,031 (19) | 2,880 (20) |
| `none` (6) | 214,386 (6) | 52,623 (6) | 62,463 (6) | 13,649 (6) |

- **The claim the rule allows:** when the facts hold the answer, facts-first used 30% of the tokens plain markdown used, with no loss in right answers. It used 98% when the answer is only on the page, and 119% when no page has it.
- **Plain text was cheaper than facts-first in every group.** So facts-first is not the cheapest form of a page, and most of its saving over markdown can be had by dropping addresses and markup. Only the median of the `sheet` group favours facts-first (2,775 against 3,585).
- **Facts-first was not more accurate:** 47 of 50 right, against 48 in each other arm. One or two answers is noise.
- **Its quotes were worse.** Seven of its answers quoted text that is not on the page; no other arm had one. Six of the seven quotes came from the generated summaries, which the model quoted as if they were the source. A format that shows summaries to an agent should mark them as not quotable, or show the source quote next to each sentence.

Two answers, both from the facts arm, were left to a reader. Claude read them and marked both wrong.

## Markdown here and markdown from Cloudflare

The converter is [turndown](https://github.com/mixmark-io/turndown) 7.2.5 with its GFM plugin. It follows the layout [Cloudflare documents](https://developers.cloudflare.com/fundamentals/reference/markdown-for-agents/) for Markdown for Agents: frontmatter from the meta tags, the body without `header`, `footer`, `nav`, scripts and styles, then JSON-LD. Inline image data is dropped and links stay as written, as Cloudflare does.

It is not Cloudflare's converter. Small differences in emphasis, link line breaks and the frontmatter remain. On one public page Cloudflare serves both ways, its markdown was 4,867 tokens and this one 5,013 (`cl100k`, 3% more). A site whose menus are plain `div`s keeps them in both.

Markdown keeps every image address and link. On image-heavy pages that is most of its tokens, which is why the `text` arm exists: if facts-first beats markdown but not plain text, the saving comes from dropping addresses, not from facts.

## Limits

- One site, 45 short pages, 50 questions, one run per question. A difference of one or two answers is noise.
- Pages that are mostly the same template are harder to tell apart than an ordinary site's.
- The facts were extracted about a week before the HTML was saved.
- Nothing here says anything about ChatGPT, Google or how often a site is cited.

## Running it

```bash
npx turbo build --filter='@atomic-content-protocol/*'
cd examples/agent-tokens && npm ci --ignore-scripts && npm test   # invented data and a fake model

node fetch.mjs --pages <pages.json> --out <data folder>           # each page once, 2 seconds apart
FILES="--data <data folder> --pages <pages.json> --facts <fact sheet.json>"
node run.mjs $FILES --dry-run                                     # no calls, no key: expected cost per arm
node --env-file=<.env> run.mjs $FILES --count                     # free token counts, makes the dry run exact
node --env-file=<.env> run.mjs $FILES --run --cap 4.5             # paid; run again to resume
node run.mjs $FILES --report
```

Before every call the harness adds the most that call could cost to what was already spent, and stops if the sum passes `--cap`. Spend is saved after every call and carries over when a run is resumed. Haiku 5.5 is $0.10 in and $0.50 out per million tokens, and five times that for a whole request whose prompt is over 100,000 tokens, which the second or third HTML page reaches ([pricing](https://platform.claude.com/docs/en/about-claude/pricing), read 2027-01-01; the SDK's `MODEL_PRICING` does not list this model yet).

The data folder needs `questions.json`: `{ "questions": [{ "id", "group", "question", "gold", "evidence", "pages" }] }`. `gold` lists what the answer must state, each as a list of accepted wordings; `evidence` is the passage that states it; `pages` are the addresses it is on. `none` questions need only `id`, `group` and `question`. A person's decisions go in `judged.json` as `{ "<id>/<arm>": "right" }`. Of the files written there, only `aggregate.md` holds numbers alone.
