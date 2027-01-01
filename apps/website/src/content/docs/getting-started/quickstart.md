---
title: Quick Start
description: "Two ways to create your first Atomic Content Object: by hand, or with the TypeScript libraries."
---

An Atomic Content Object is a Markdown file with structured YAML frontmatter. You can write one in any text editor, with no dependencies, or create one with the TypeScript libraries.

---

## Path 1: Write one by hand

The minimal valid ACO has exactly six required fields. Create a file called `my-first-aco.md`:

```yaml
---
id: "550e8400-e29b-41d4-a716-446655440000"
acp_version: "0.3"
object_type: "aco"
source_type: "manual"
created: "2026-04-10T12:00:00Z"
author:
  id: "your-user-id"
  name: "Your Name"
---

Your knowledge content goes here. This is standard Markdown.

You can use **bold**, _italics_, `code`, headers, lists, and anything else CommonMark supports.
```

That is a valid ACO. You can open it in Obsidian, any text editor, or process it with any Markdown parser.

### The six required fields

| Field | What it is |
|-------|-----------|
| `id` | Globally unique identifier. UUID v7 recommended; UUID v4 accepted. |
| `acp_version` | Protocol version. Use `"0.3"` for the current [spec version](/spec/versions/). |
| `object_type` | Always `"aco"` for a knowledge object. |
| `source_type` | How this was created: `manual`, `link`, `uploaded_md`, `converted_pdf`, `converted_doc`, `converted_video`, `selected_text`, `llm_capture`. |
| `created` | ISO 8601 timestamp with timezone, e.g. `"2026-04-10T12:00:00Z"`. |
| `author` | Object with `id` and `name` subfields. |

### Adding optional fields

Once the required fields are in place, you can add as much or as little enrichment as you need:

```yaml
---
id: "550e8400-e29b-41d4-a716-446655440000"
acp_version: "0.3"
object_type: "aco"
source_type: "link"
created: "2026-04-10T12:00:00Z"
author:
  id: "your-user-id"
  name: "Your Name"

# Optional enrichment
title: "My notes on the ACP spec"
language: "en"
tags: ["acp", "knowledge-management", "notes"]
summary: "Personal notes covering the ACP schema and how to implement it."

# Optional access control
visibility: "private"
agent_accessible: false
status: "draft"
---

Content here.
```

---

## Path 2: Use the libraries

Install the core library, and the enrichment library if you want model-written fields:

```bash
npm install @atomic-content-protocol/core @atomic-content-protocol/enrichment
```

Create, validate and store an object:

```typescript
import { createACO, validateACO, FilesystemAdapter } from "@atomic-content-protocol/core";

const aco = await createACO({
  title: "My first Atomic Content Object",
  body: "Content here...",
  source_type: "manual",
  author: { id: "user-1", name: "Your Name" },
});

const { valid, errors, warnings } = validateACO(aco.frontmatter, aco.body);

await new FilesystemAdapter("./vault").putACO(aco);
```

Add a summary, tags, entities, classification and language, each with a provenance record that names the model (set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` first):

```typescript
import { ProviderRouter, UnifiedPipeline } from "@atomic-content-protocol/enrichment";

const router = ProviderRouter.fromConfig({ anthropic: { apiKey: process.env.ANTHROPIC_API_KEY! } });
const { aco: enriched } = await new UnifiedPipeline().enrich(aco, router);
```

Fields you wrote by hand are never overwritten.

---

## Next Steps

- Back a fact with its source: [Facts with receipts](/getting-started/facts-with-receipts/)
- Write your own reader or checker: [Implement it yourself](/spec/implement/)
- Read the [ACO field reference](/spec/aco/) for the complete schema
- See [ACO Examples](/examples/aco-examples/) for real-world patterns
- Understand [Enrichment and Provenance](/spec/enrichment/) to know how auto-generated fields work
