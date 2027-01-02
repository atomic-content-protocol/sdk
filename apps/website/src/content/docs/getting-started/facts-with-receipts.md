---
title: Facts with receipts
description: A fact that carries the exact quote and page it came from, so anyone can check it without trusting whoever wrote it.
---

A fact in an Atomic Content Object can carry a receipt: the exact quote it came from, the page, when the page was read, and a hash of the page text. Anyone can check it later. No model is needed, and you do not have to trust whoever wrote the fact.

## A real one

[RFC 2606](https://www.rfc-editor.org/rfc/rfc2606.html) is a short public document about reserved domain names. One sentence in it reads:

> IANA has agreed to the four top level domain name reservations specified in this document and will reserve them for the uses indicated.

Here is a fact from that sentence, with its receipt:

```json
{
  "facts": [
    {
      "type": "reservations",
      "value": "four top level domain name reservations",
      "receipt": {
        "quote": "IANA has agreed to the four top level domain name reservations specified in this document",
        "start": 3851,
        "end": 3940,
        "url": "https://www.rfc-editor.org/rfc/rfc2606.html",
        "read_at": "2027-01-01T18:38:36Z",
        "extractor": "acp-core-extract/2",
        "content_hash": "sha256:6c4cbd4285f57e4a350777166415abeab1120ea69e0921f460ce774b75aea0b4"
      }
    }
  ]
}
```

To check it, copy it into the [checker](/check/) as an Atomic Content Object. We did, on 1 January 2027:

| What we sent | Result |
|---|---|
| The fact as above | **Found on the source page.** The page is read in a newer way than when the receipt was made, and the exact quote is still there. |
| `value` changed to "five top level domain name reservations" | **The quote does not say this.** The quote is on the page, but it does not say five. |
| `quote` changed to say "five" | **Could not check.** The altered quote is not on the page. The receipt is from an older version of our page reader, so the checker does not go as far as saying the quote is gone. |

## What a receipt proves, and what it does not

It proves that the page said this when it was read, and a recheck shows whether the page says it now.

It does not prove that:

- **the page is right.** A wrong page gives a wrong fact with a valid receipt.
- **the quote was read in context.** Read it next to the fact.
- **the fact was approved by anyone.** That is a separate claim, [`attested_by`](/spec/aco/#318-trust), and it is only as good as whoever wrote it.

## What it costs an agent to read

We asked a model 50 questions about one 45-page website, giving it the same pages in four forms. One run, 1 January 2027. Mean input tokens per question:

| The answer was | HTML | Markdown | Facts first | Plain text |
|---|---:|---:|---:|---:|
| in the facts (24 questions) | 92,437 | 22,588 | 6,657 | 5,798 |
| only on a page (20) | 40,627 | 10,360 | 10,031 | 2,880 |
| nowhere (6) | 214,386 | 52,623 | 62,463 | 13,649 |

- **When the facts held the answer, reading them first used 30% of the tokens Markdown did.** When they did not, it saved almost nothing, or cost more.
- **Plain text was cheaper still.** Receipts are for checking, not for saving tokens.
- **Answers were not more accurate:** 47 of 50 right with facts first, 48 with each other form.
- **Seven facts-first answers quoted text that is not on the page.** Six of those quotes came from summaries a model had written. Quote the receipt, never the summary.

This is one site and one run, so a difference of one or two answers means nothing. The [method, harness and limits](https://github.com/atomic-content-protocol/sdk/tree/main/examples/agent-tokens) are public.

## Next

- [Check a quote](/check/)
- [Implement it yourself](/spec/implement/), in any language
- [Receipts in the field reference](/spec/aco/#317-receipts)
