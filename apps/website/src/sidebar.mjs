// The docs sidebar. astro.config.mjs passes it to Starlight, and /llms.txt lists pages in the same order.
export const sidebar = [
  {
    label: "Getting Started",
    items: [
      { label: "What are Atomic Content Objects?", slug: "getting-started/what-is-acp" },
      { label: "Facts with receipts", slug: "getting-started/facts-with-receipts" },
      { label: "Quick Start", slug: "getting-started/quickstart" },
      { label: "Publish on your own site", slug: "getting-started/publish" },
    ],
  },
  {
    label: "Specification",
    items: [
      { label: "ACO (Atomic Content Object)", slug: "spec/aco" },
      { label: "Container", slug: "spec/container" },
      { label: "Collection", slug: "spec/collection" },
      { label: "Enrichment & Provenance", slug: "spec/enrichment" },
      { label: "Relationships", slug: "spec/relationships" },
      { label: "Access Model", slug: "spec/access" },
      { label: "Implement it yourself", slug: "spec/implement" },
      { label: "Versions and changes", slug: "spec/versions" },
      { label: "Exchange (draft)", slug: "spec/exchange" },
    ],
  },
  {
    label: "Examples",
    items: [{ label: "ACO Examples", slug: "examples/aco-examples" }],
  },
  {
    label: "Tools",
    items: [{ label: "Check a web page", slug: "check" }],
  },
];
