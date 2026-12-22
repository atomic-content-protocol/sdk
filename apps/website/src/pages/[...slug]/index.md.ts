import { type CollectionEntry, getCollection } from "astro:content";
import type { APIRoute, GetStaticPaths } from "astro";
import { pageMarkdown } from "../../agent-ready";

// One Markdown file per docs page: /spec/aco/ -> /spec/aco/index.md, / -> /index.md.
export const getStaticPaths = (async () => {
  const docs = await getCollection("docs", ({ data }) => !data.draft);
  return docs.map((doc) => ({ params: { slug: doc.id === "index" ? undefined : doc.id }, props: { doc } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute<{ doc: CollectionEntry<"docs"> }> = ({ props }) => {
  const { doc } = props;
  const markdown = pageMarkdown({
    id: doc.id,
    title: doc.data.title,
    description: doc.data.description,
    body: doc.body ?? "",
  });
  return new Response(markdown, { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
};
