---
title: Implement it yourself
description: The minimum needed to read, write and check Atomic Content Objects without our libraries, with a JSON Schema and test cases.
---

You do not need our code. This page is the minimum for someone writing their own, and the files to test it with.

| File | What it is |
|---|---|
| [aco.schema.json](/schema/0.3/aco.schema.json) | JSON Schema (draft 2020-12) for the frontmatter. Also for a [Container](/schema/0.3/container.schema.json) and a [Collection](/schema/0.3/collection.schema.json). |
| [cases.json](/conformance/0.3/cases.json) | 66 inputs with the answer each should give. |
| [receipts.py](https://github.com/atomic-content-protocol/sdk/blob/main/examples/python-receipts/receipts.py) | A receipt checker in Python, standard library only. We wrote it, so it is a second implementation, not an independent one. |

## Pick what you support

Each level works on its own. You can use receipts and nothing else.

1. **Read.** Parse the YAML frontmatter and the Markdown body. Ignore fields you do not know, and do not refuse an object because its `acp_version` is later than yours.
2. **Write.** Include the six required fields. Set `acp_version` to the spec version you follow.
3. **Check receipts.** Follow the steps below.

## Check a receipt

You need the receipt and the text of its page.

1. **Check its shape** against the schema, and that `end - start` equals the length of `quote`. If either fails, the result is `cannot_check`.
2. **Read the page** at `url`. If you cannot, or you got a block page or an almost empty one, the result is `cannot_check`.
3. **Normalise the text.** Change CRLF and lone CR to LF, trim the outer whitespace listed below, then apply Unicode NFC.
4. **If you used the extractor the receipt names,** hash the normalised text as UTF-8 with SHA-256. If the hash equals `content_hash` and the text from `start` to `end` equals `quote`, the result is `verified`.
5. **Otherwise search for the exact quote.** If it is there, the result is `still_stated`. A match that cuts a number in half does not count: "40 per night" is not in "$140 per night".
6. **If it is not there,** the result is `gone` only when you read the whole page with the same extractor. Otherwise it is `cannot_check`.

`cannot_check` is never a pass, and never `gone`.

Our extractor is part of our library, so other software will normally reach `still_stated`, not `verified`. That is a real answer: the exact quote is on the page.

### Where implementations go wrong

- **Offsets count UTF-16 code units.** An emoji is two. Python, Go and Rust count differently, so convert.
- **Trim exactly these characters:** U+0009 to U+000D, U+0020, U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and U+FEFF. Python's `strip()` uses another set.
- **A schema cannot check everything.** It does not compare `end - start` with the quote, and it counts characters where the spec counts UTF-16 code units.

## Check that a quote states the fact

A quote can be on the page and still not back the fact. Split `value` and `quote` into words: runs of letters, numbers and combining marks, joined by an apostrophe inside a word. Apply Unicode NFKC, lowercase them, and treat a curly apostrophe as a straight one. Every word of `value` must be among the words of `quote`. A value with no words is never stated.

This catches a changed number or name. It does not understand meaning, so "not open on Monday" passes for "open on Monday".

## Run the cases

`cases.json` has five lists. Each case has a `name`, its input, and the expected answer.

| List | Input | Answer |
|---|---|---|
| `validate` | `object` | `valid`. Where `json_schema_catches` is `false`, the schema alone accepts the object and your code must refuse it. |
| `hash` | `text` | `content_hash` |
| `verify_receipt` | `receipt`, `text` | `expected`: `ok`, `malformed`, `hash_mismatch` or `quote_mismatch` |
| `recheck` | `receipt`, `page` (`null` when it could not be read) | `expected`: one of the four results above |
| `stated` | `value`, `quote` | `expected`: `true` or `false` |

If you think a case is wrong, or the spec does not tell you enough to pass one, that is a bug in the spec. Please [open an issue](https://github.com/atomic-content-protocol/sdk/issues).

If you have built something that passes them, [tell us](https://github.com/atomic-content-protocol/sdk/issues) and we will link to it here.
