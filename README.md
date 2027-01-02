# Atomic Content Protocol SDK

[![npm version](https://img.shields.io/npm/v/@atomic-content-protocol/core)](https://www.npmjs.com/package/@atomic-content-protocol/core)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![Build](https://img.shields.io/github/actions/workflow/status/atomic-content-protocol/sdk/ci.yml)](https://github.com/atomic-content-protocol/sdk/actions)

[atomiccontentprotocol.org](https://atomiccontentprotocol.org)

Atomic Content Objects are Markdown files with structured frontmatter. This repository holds their spec and the TypeScript libraries that create, validate and enrich them.

Stacklist stores its cards as Atomic Content Objects. We are building on them so that every fact and summary sentence Stacklist writes carries the passage it came from, which anyone can recheck against the original page.

---

## Atomic Content Objects

The body is plain Markdown. The frontmatter records what the content is, where it came from, and which fields a model wrote.

```markdown
---
id: "01952a3b-4c8d-7e9f-a0b1-c2d3e4f56789"
acp_version: "0.3"
object_type: "aco"
source_type: "link"
created: "2026-01-01T09:00:00Z"
author:
  id: "developer@example.com"
  name: "Your Name"
source_url: "https://example.com/article"
title: "An article worth keeping"
---

The article text, in Markdown.
```

Six fields are required. Everything else is optional. The full field reference is at [atomiccontentprotocol.org/spec/aco](https://atomiccontentprotocol.org/spec/aco/).

To read, write or check them without these libraries, see [Implement it yourself](https://atomiccontentprotocol.org/spec/implement/): a JSON Schema, test cases and the rules. How the spec changes is in [GOVERNANCE.md](GOVERNANCE.md).

---

## Packages

| Package | Status | What it does |
|---|---|---|
| [`@atomic-content-protocol/core`](packages/core) | Maintained | Schema, validation, parse and serialize, storage adapters. No AI dependencies. |
| [`@atomic-content-protocol/enrichment`](packages/enrichment) | Maintained | Model-written summary, tags, entities, classification and language, each with a provenance record. |
| [`@atomic-content-protocol/web`](packages/web) | Maintained | Turns every page of a website into an Atomic Content Object at build time. |
| [`@atomic-content-protocol/mcp`](packages/mcp) | Not released yet | An MCP server with one tool: read a page's facts and check their quotes against the live source page. |

`@atomic-content-protocol/cli` and the older `@atomic-content-protocol/mcp` (0.4.0 and below, a different server) are deprecated on npm; their published versions stay installable, and their source is in git history up to the [`v0.4.0`](https://github.com/atomic-content-protocol/sdk/tree/v0.4.0) tag. Use `core` and `enrichment` instead. The hosted MCP server at `mcp.atomiccontentprotocol.org` is shut down.

---

## Quick start

```bash
npm install @atomic-content-protocol/core @atomic-content-protocol/enrichment
```

```typescript
import { createACO, FilesystemAdapter } from '@atomic-content-protocol/core';
import { ProviderRouter, UnifiedPipeline } from '@atomic-content-protocol/enrichment';

// Create and store an Atomic Content Object
const storage = new FilesystemAdapter('./vault');
const aco = await createACO({
  title: 'My Knowledge',
  body: 'Content here...',
  source_type: 'manual',
  author: { id: 'user-1', name: 'Developer' },
});
await storage.putACO(aco);

// Add model-written fields, each with a provenance record
const router = ProviderRouter.fromConfig({
  anthropic: { apiKey: process.env.ANTHROPIC_API_KEY! },
});
const pipeline = new UnifiedPipeline();
const { aco: enriched } = await pipeline.enrich(aco, router);
await storage.putACO(enriched);
```

You can also write one by hand: any `.md` file with the six required fields is valid.

### `@atomic-content-protocol/core`

Zero AI dependencies. Requires Node.js ≥ 20 (it uses `node:fs`, `node:crypto` and `node:dns`).

```typescript
import {
  createACO,          // Build a fully-initialised object with generated fields
  validateACO,        // Non-throwing validation against the schema
  parseACO,           // Parse a .md file string into { frontmatter, body }
  parseAndValidateACO,// Parse + validate in one call
  serializeACO,       // Serialize back to a .md string
  FilesystemAdapter,  // Read/write objects from a local directory
  getRelatedACOs,     // Traverse relationship edges
  generateId,         // Generate a UUID v7
  computeContentHash, // SHA-256 of the content body
  computeTokenCounts, // Per-tokenizer token count estimates
  migrate,            // Migrate an object from an older acp_version
} from '@atomic-content-protocol/core';
```

### `@atomic-content-protocol/enrichment`

Model pipelines over Anthropic, OpenAI and Ollama. Depends on `core`.

```typescript
import {
  ProviderRouter,         // Route completions across providers with fallback + circuit-breaker
  UnifiedPipeline,        // Tags + summary + entities + classification in one model call
  TagPipeline,            // Tags only
  SummaryPipeline,        // Summary only
  EntityPipeline,         // Named entity extraction
  ClassificationPipeline, // Content type classification
  EmbedPipeline,          // Embedding generation
  BatchEnricher,          // Enrich many objects (serial by default, optional concurrency)
} from '@atomic-content-protocol/enrichment';
```

### `@atomic-content-protocol/web`

See [`packages/web`](packages/web).

---

## Enrichment

One model call adds up to five fields. A field a model wrote carries a `provenance` record; a field without one was written by a person.

**Before:**

```yaml
---
id: "01952a3b..."
acp_version: "0.3"
object_type: "aco"
source_type: "link"
created: "2026-01-15T10:00:00Z"
author: { id: "dev@example.com", name: "Developer" }
title: "Understanding RAG Architectures"
source_url: "https://example.com/rag-guide"
---
Retrieval-Augmented Generation (RAG) combines...
```

**After `UnifiedPipeline`:**

```yaml
---
id: "01952a3b..."
acp_version: "0.3"
object_type: "aco"
source_type: "link"
created: "2026-01-15T10:00:00Z"
author: { id: "dev@example.com", name: "Developer" }
title: "Understanding RAG Architectures"
source_url: "https://example.com/rag-guide"
tags: ["rag", "retrieval", "llm", "vector-database", "ai-architecture"]
summary: "A technical guide to RAG architectures, covering retrieval strategies, chunking methods, and embedding models for production LLM applications."
classification: "tutorial"
language: "en"
key_entities:
  - { type: "technology", name: "RAG", confidence: 0.98 }
  - { type: "technology", name: "vector database", confidence: 0.95 }
  - { type: "concept", name: "embedding", confidence: 0.92 }
provenance:
  tags: { model: "claude-haiku-4-5", timestamp: "2026-01-15T10:00:03Z" }
  summary: { model: "claude-haiku-4-5", timestamp: "2026-01-15T10:00:03Z" }
---
Retrieval-Augmented Generation (RAG) combines...
```

---

## Provider fallback

`ProviderRouter` falls back across providers with circuit breakers:

```
Claude Haiku 4.5 ($1.00/1M input)   ← primary
    ↓ circuit trips after 5 failures
GPT-5.6 Luna ($0.20/1M input)       ← automatic fallback
    ↓ circuit trips after 5 failures
Ollama (local, free)                 ← self-hosted fallback
```

Pick a quality tier instead of hardcoding model ids. `fast` is the default and fits tag, summary and entity extraction; use `best` for high-value content:

| Tier | Anthropic | OpenAI | Input / Output per 1M tokens |
|---|---|---|---|
| `fast` (default) | `claude-haiku-4-5` | `gpt-5.6-luna` | $1 / $5 · $0.20 / $1.20 |
| `balanced` | `claude-sonnet-5` | `gpt-5.6-terra` | $2 / $10 · $2 / $12 |
| `best` | `claude-opus-5` | `gpt-5.6-sol` | $5 / $25 · $4 / $20 |

```typescript
const router = ProviderRouter.fromConfig({
  quality: 'best',
  anthropic: { apiKey: process.env.ANTHROPIC_API_KEY! },
  openai: { apiKey: process.env.OPENAI_API_KEY! },     // fallback
  ollama: { baseUrl: 'http://localhost:11434' },         // local fallback
});
```

Each provider is wrapped in a `CircuitBreaker` that counts consecutive failures, skips the provider once it trips, and probes it again after 30 seconds.

---

## Development

**Requirements:** Node.js >= 20, npm >= 10

```bash
git clone https://github.com/atomic-content-protocol/sdk.git
cd sdk
npm install
npx turbo build
npx turbo test
```

**Run the demo:**

```bash
export ANTHROPIC_API_KEY=sk-ant-...
npx tsx examples/demo-enrich-url.ts https://example.com/some-article
```

This fetches the URL, creates an Atomic Content Object, enriches it in one model call, and writes the result to `./demo-vault/`.

**Package structure:**

```
packages/
  core/        # @atomic-content-protocol/core
  enrichment/  # @atomic-content-protocol/enrichment
  web/         # @atomic-content-protocol/web
apps/
  website/     # atomiccontentprotocol.org
examples/
  demo-enrich-url.ts
spec/          # Pointer to the published specification
```

---

## License

[Apache 2.0](LICENSE)

---

## Links

- Website: [atomiccontentprotocol.org](https://atomiccontentprotocol.org)
- GitHub: [github.com/atomic-content-protocol/sdk](https://github.com/atomic-content-protocol/sdk)
- Spec: [atomiccontentprotocol.org/spec/aco](https://atomiccontentprotocol.org/spec/aco/) (sources in [`apps/website/src/content/docs/spec`](apps/website/src/content/docs/spec/))
