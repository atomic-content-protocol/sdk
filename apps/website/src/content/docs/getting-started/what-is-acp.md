---
title: What are Atomic Content Objects?
description: Atomic Content Objects are Markdown files with structured frontmatter that records where the content came from.
---

An Atomic Content Object is a Markdown file with structured YAML frontmatter. The body is the content. The frontmatter records what the content is, where it came from, and which fields a person wrote and which a model wrote.

Any text editor can open one. Any Markdown tool can read one.

## An example

```yaml
---
id: "01952a3b-4c5d-7e8f-9a0b-1c2d3e4f5a6b"
acp_version: "0.3"
object_type: "aco"
source_type: "link"
created: "2026-02-23T10:30:00Z"
author:
  id: "user-uuid"
  name: "Your Name"

source_url: "https://example.com/article"
title: "An article worth keeping"
language: "en"
summary: "A two-sentence summary of the article."
tags: ["example"]

provenance:
  summary:
    model: "claude-haiku-4-5"
    timestamp: "2026-02-23T10:31:00Z"
---

The article text, in Markdown.
```

The first six fields are required. Everything else is optional.

## What the frontmatter records

- **Where the content came from.** `source_type` says how it was created (a link, an upload, selected text, a manual note). `source_url` points at the original page. See the [field reference](/spec/aco/).
- **Who wrote each field.** A field a model generated carries a provenance record: which model, and when. A field with no provenance record was written by a person. See [Enrichment and provenance](/spec/enrichment/).
- **What backs a fact.** A fact or summary sentence can carry the exact quote and page it came from. See [Facts with receipts](/getting-started/facts-with-receipts/).
- **How objects relate.** Typed links such as `references`, `derived-from` and `supports`. See [Relationships](/spec/relationships/).
- **Who may read it.** Visibility, agent access and license are set separately. See [Access model](/spec/access/).

Objects can be grouped into an ordered [Container](/spec/container/), and Containers into a [Collection](/spec/collection/).

## Why Stacklist uses them

Stacklist stores its cards as Atomic Content Objects. We are building on them so that every fact and summary sentence Stacklist writes carries the passage it came from, which anyone can recheck against the original page.

## License

The spec and the reference libraries are open source under Apache-2.0.
