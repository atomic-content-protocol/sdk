import { getCollection } from "astro:content";
import type { APIRoute } from "astro";
import { llmsTxt } from "../agent-ready";
import { sidebar } from "../sidebar.mjs";

export const GET: APIRoute = async ({ site }) => {
  const docs = await getCollection("docs", ({ data }) => !data.draft);
  const body = llmsTxt({
    site: site?.href ?? "https://www.atomiccontentprotocol.org/",
    title: "Atomic Content Objects",
    description:
      "Atomic Content Objects are Markdown files with structured frontmatter. The frontmatter records what the content is, where it came from, when it was made, and which fields a model wrote. The specification is open under Apache-2.0.",
    details: [
      "Each link below is the Markdown version of a page on this site. Every HTML page has one at the same URL plus `index.md` (for example `/spec/aco/` and `/spec/aco/index.md`), and the HTML URL returns Markdown when requested with `Accept: text/markdown`.",
      "The Specification pages are the normative field reference. Start with the Atomic Content Object page, then read Enrichment & Provenance for how model-written fields are recorded.",
    ].join("\n\n"),
    pages: docs.map((doc) => ({
      id: doc.id,
      title: doc.data.title,
      description: doc.data.description,
      body: doc.body ?? "",
    })),
    sidebar,
    optional: [
      {
        label: "Source code",
        url: "https://github.com/atomic-content-protocol/sdk",
        description: "the TypeScript SDK and the source of this site",
      },
      {
        label: "Sitemap",
        url: new URL("/sitemap-index.xml", site ?? "https://www.atomiccontentprotocol.org/").href,
        description: "every HTML page on this site",
      },
    ],
  });
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
