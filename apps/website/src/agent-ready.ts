// Markdown versions of the docs pages and the /llms.txt index (https://llmstxt.org, v2.1).
// Pure functions, so they can be tested without an Astro build.

export interface Page {
  id: string;
  title: string;
  description?: string;
  body: string;
}

export interface SidebarGroup {
  label: string;
  items: { slug?: string }[];
}

export interface LlmsTxtInput {
  site: string;
  title: string;
  description: string;
  details: string;
  pages: Page[];
  sidebar: SidebarGroup[];
  optional: { label: string; url: string; description: string }[];
}

/** Path of a page's Markdown version: `/spec/aco/` -> `/spec/aco/index.md`, `/` -> `/index.md`. */
export function markdownPath(id: string): string {
  return id === "index" || id === "" ? "/index.md" : `/${id}/index.md`;
}

/** An MDX body without its import lines and component tags, which mean nothing in plain Markdown. */
function withoutComponents(body: string): string {
  return body
    .replace(/^import .+ from .+;\n/gm, "")
    .replace(/^<[A-Z]\w* \/>\n/gm, "")
    .replace(/\n{3,}/g, "\n\n");
}

/** The Markdown version of one page: its title, its description as a summary, then the source body. */
export function pageMarkdown(page: Page): string {
  const parts = [`# ${page.title}`];
  if (page.description) parts.push(`> ${page.description}`);
  parts.push(withoutComponents(page.body).trim());
  return `${parts.join("\n\n")}\n`;
}

function entry(site: string, page: Page): string {
  const url = new URL(markdownPath(page.id), site).href;
  return `- [${page.title}](${url})${page.description ? `: ${page.description}` : ""}`;
}

/** /llms.txt: pages grouped by sidebar section, each linked to its Markdown version. */
export function llmsTxt(input: LlmsTxtInput): string {
  const byId = new Map(input.pages.map((page) => [page.id, page]));
  const listed = new Set<string>();
  const sections: string[] = [];

  for (const group of input.sidebar) {
    const lines: string[] = [];
    for (const item of group.items) {
      const page = item.slug === undefined ? undefined : byId.get(item.slug);
      if (!page) continue;
      listed.add(page.id);
      lines.push(entry(input.site, page));
    }
    if (lines.length > 0) sections.push(`## ${group.label}\n\n${lines.join("\n")}`);
  }

  // Pages outside the sidebar (the home page, anything added later) still get listed.
  const unlisted = input.pages.filter((page) => !listed.has(page.id)).map((page) => entry(input.site, page));
  if (unlisted.length > 0) sections.unshift(`## Overview\n\n${unlisted.join("\n")}`);

  if (input.optional.length > 0) {
    const lines = input.optional.map((link) => `- [${link.label}](${link.url}): ${link.description}`);
    sections.push(`## Optional\n\n${lines.join("\n")}`);
  }

  return `${[`# ${input.title}`, `> ${input.description}`, input.details.trim(), ...sections].join("\n\n")}\n`;
}
