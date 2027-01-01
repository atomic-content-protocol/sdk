# ACP Specification

The normative specification is published on the website and versioned with it:

- Overview: https://atomiccontentprotocol.org/getting-started/what-is-acp/
- ACO (Atomic Content Object): https://atomiccontentprotocol.org/spec/aco/
- Container: https://atomiccontentprotocol.org/spec/container/
- Collection: https://atomiccontentprotocol.org/spec/collection/
- Enrichment & Provenance: https://atomiccontentprotocol.org/spec/enrichment/
- Relationships: https://atomiccontentprotocol.org/spec/relationships/
- Access Model: https://atomiccontentprotocol.org/spec/access/
- Implement it yourself: https://atomiccontentprotocol.org/spec/implement/
- Versions and changes: https://atomiccontentprotocol.org/spec/versions/

For other implementations: the [JSON Schemas](../apps/website/public/schema/) (made from the Zod schemas with `npm run schemas` in `apps/website`) and the [test cases](../apps/website/public/conformance/) (written by hand). How the spec changes: [GOVERNANCE.md](../GOVERNANCE.md).

Source files live in [`apps/website/src/content/docs/spec/`](../apps/website/src/content/docs/spec/). The Zod schemas in [`packages/core/src/schema/`](../packages/core/src/schema/) are the reference implementation; a mismatch between the two is a bug.
