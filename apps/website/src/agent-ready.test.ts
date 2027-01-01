import assert from "node:assert/strict";
import { test } from "node:test";
import { llmsTxt, markdownPath, pageMarkdown } from "./agent-ready.ts";

test("markdownPath puts index.md under the page's directory URL", () => {
  assert.equal(markdownPath("index"), "/index.md");
  assert.equal(markdownPath("spec/aco"), "/spec/aco/index.md");
});

test("pageMarkdown leads with the title and description, then the body", () => {
  const md = pageMarkdown({
    id: "spec/aco",
    title: "ACO",
    description: "Field reference.",
    body: "\n## Fields\n\nText.\n\n",
  });
  assert.equal(md, "# ACO\n\n> Field reference.\n\n## Fields\n\nText.\n");
});

test("pageMarkdown omits the summary line when there is no description", () => {
  assert.equal(pageMarkdown({ id: "a", title: "A", body: "Body" }), "# A\n\nBody\n");
});

test("pageMarkdown drops MDX imports and component tags", () => {
  const body = 'import Tool from "./Tool.astro";\n\nBefore.\n\n<Tool />\n\nAfter <b>this</b>.\n';
  assert.equal(pageMarkdown({ id: "a", title: "A", body }), "# A\n\nBefore.\n\nAfter <b>this</b>.\n");
});

test("llmsTxt follows the llms.txt layout and lists every page once", () => {
  const txt = llmsTxt({
    site: "https://example.org/",
    title: "Site",
    description: "Summary.",
    details: "Details.",
    pages: [
      { id: "index", title: "Home", description: "Start here.", body: "" },
      { id: "spec/b", title: "B", body: "" },
      { id: "spec/a", title: "A", description: "First.", body: "" },
    ],
    sidebar: [
      { label: "Spec", items: [{ slug: "spec/a" }, { slug: "spec/b" }, { slug: "spec/missing" }] },
      { label: "Empty", items: [{}] },
    ],
    optional: [{ label: "Code", url: "https://example.com/code", description: "the source" }],
  });
  assert.equal(
    txt,
    [
      "# Site",
      "> Summary.",
      "Details.",
      "## Overview\n\n- [Home](https://example.org/index.md): Start here.",
      "## Spec\n\n- [A](https://example.org/spec/a/index.md): First.\n- [B](https://example.org/spec/b/index.md)",
      "## Optional\n\n- [Code](https://example.com/code): the source",
    ].join("\n\n") + "\n"
  );
});
