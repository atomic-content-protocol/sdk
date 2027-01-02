import { readFileSync } from "node:fs";
import { checkPage, type PageCheck } from "@atomic-content-protocol/core";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { DATA, format, untrusted } from "./format.js";
import { pinnedFetch } from "./pinned-fetch.js";

/** One deadline for all pages of a check, under the 60 seconds MCP clients commonly wait. */
const DEADLINE_MS = 45_000;

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};

const DESCRIPTION = `Read the facts a web page publishes about itself or its subject, each with the exact quote it came from, and check whether that quote is on the source page right now.

Use it when asked about a specific page and the answer should be backed by a quote. Give the page's public https address.

It returns facts only when the page publishes an Atomic Content Object. Most pages do not; the answer then says so, and you should read the page another way. On the source page means the source says it, not that it is true. When you use a fact, give its quote and source, and say whose word it is.`;

export type Check = (url: string, signal: AbortSignal) => Promise<PageCheck>;

const check: Check = (url, signal) =>
  checkPage(url, { fetch: pinnedFetch(AbortSignal.any([signal, AbortSignal.timeout(DEADLINE_MS)])) });

export function createServer(run: Check = check): McpServer {
  const server = new McpServer({ name: "atomic-content-protocol", version });
  server.registerTool(
    "check_page",
    {
      title: "Check a page's facts",
      description: DESCRIPTION,
      inputSchema: z.object({
        url: z.string().max(2048).describe("The page's address, for example https://example.com/rooms"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url }, { mcpReq }) => {
      try {
        return { content: [{ type: "text", text: format(await run(url, mcpReq.signal)) }] };
      } catch (err: unknown) {
        // The message can quote an address the page chose.
        const reason = untrusted(err instanceof Error ? err.message : String(err), 300);
        const text = `The page could not be checked, so there are no facts to return. ${DATA}\nreason: ${reason}`;
        return { content: [{ type: "text", text }], isError: true };
      }
    }
  );
  return server;
}
