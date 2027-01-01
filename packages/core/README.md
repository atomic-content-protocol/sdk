# @atomic-content-protocol/core

Core schema, validation, and file I/O for the [Atomic Content Protocol](https://atomiccontentprotocol.org).

An **Atomic Content Object (ACO)** is a Markdown file with structured YAML frontmatter — a format that's both human-readable and machine-addressable.

## Install

```bash
npm install @atomic-content-protocol/core
```

## Quick start

```typescript
import { createACO, validateACO, parseACO, serializeACO, FilesystemAdapter } from "@atomic-content-protocol/core";

const aco = await createACO({
  title: "My First ACO",
  author: { id: "you@example.com", name: "Your Name" },
  body: "# Hello, world\n\nThe smallest valid ACO.",
});

const { valid, errors } = validateACO(aco.frontmatter);

const markdown = serializeACO(aco.frontmatter, aco.body); // "---\n…\n---\n# Hello, world…\n"
const parsed = parseACO(markdown);                          // { frontmatter, body, raw }

const vault = new FilesystemAdapter("./vault");
await vault.putACO(aco);
```

## Check a page

Start from a page's address and nothing else:

```bash
npx @atomic-content-protocol/core https://example.com/rooms
```

It follows the page's Markdown link, validates the Atomic Content Object there and rechecks each receipt against its live page, as in the [draft exchange](https://www.atomiccontentprotocol.org/spec/exchange/). No account, key or model call. Add `--json` for the full result. The exit code is 0 when the object is valid and every claim holds up, 1 when not, and 2 when the page could not be read.

In code, `checkPage(url)` returns the same result. A `confirmed` fact means its quote is on the page and contains the fact's words and numbers. It does not mean the fact is true.

It reads public `https` addresses only, at most 20 source pages for one object.

## Runtime support

Node.js ≥ 20. The package entry point uses `node:fs`, `node:crypto` and `node:dns` (filesystem vault, content hashing, SSRF-safe URL fetching), so it is not browser-bundleable as a whole. The Zod schemas in `schema/` have no Node dependencies and can be deep-imported by browser code once subpath exports land (planned for 0.3).

## What's in the package

- `schema/` — Zod validators for ACO, Container, Collection, edges, provenance
- `types/` — Runtime TypeScript interfaces
- `io/` — `parseACO`, `parseAndValidateACO`, `serializeACO`
- `storage/` — `IStorageAdapter`, `FilesystemAdapter`
- `graph/` — `getRelatedACOs` for relationship traversal
- `utils/` — `generateId`, `computeContentHash`, `computeTokenCounts`, error classes
- `migrate` — version migration helpers

## Links

- Protocol spec: [atomiccontentprotocol.org](https://atomiccontentprotocol.org)
- Repository: [github.com/atomic-content-protocol/sdk](https://github.com/atomic-content-protocol/sdk)
- Issues: [github.com/atomic-content-protocol/sdk/issues](https://github.com/atomic-content-protocol/sdk/issues)

## Stewardship

The Atomic Content Protocol is an open standard stewarded by [Stacks, Inc](https://www.stacks.inc/) — the company behind [Stacklist](https://stacklist.com).

## License

Apache-2.0
