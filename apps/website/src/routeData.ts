import { defineRouteMiddleware } from "@astrojs/starlight/route-data";
import { markdownPath } from "./agent-ready";

// Every docs page links its Markdown version and the /llms.txt that describes it (llmstxt.org v2.1).
export const onRequest = defineRouteMiddleware((context) => {
  const { entry, head } = context.locals.starlightRoute;
  if (entry.id === "404") return;
  head.push(
    { tag: "link", attrs: { rel: "alternate", type: "text/markdown", href: markdownPath(entry.id) } },
    { tag: "link", attrs: { rel: "describedby", href: "/llms.txt" } }
  );
});
