import {
  computeContentHash,
  createACO,
  parseACO,
  type Receipt,
  recheckReceipts,
  serializeACO,
  validateACO,
} from "@atomic-content-protocol/core";
import { expect, it } from "vitest";
import { handleWithACP, prefersMarkdown } from "./serve.js";

// The draft exchange (apps/website/src/content/docs/spec/exchange.md): a reader that knows one page
// address and nothing about this package finds the object, validates it and rechecks its receipt.

const PAGE = "https://inn.test/rooms";
const quote = "The inn has 27 guest rooms on two floors";
const text = `${quote}. ${"Breakfast is served in the old mill every morning. ".repeat(12)}`.trim();

async function publisher(pageText = text) {
  const aco = await createACO({
    body: text,
    source_type: "link",
    author: { id: "inn", name: "The Inn" },
    frontmatter: {
      source_url: PAGE,
      agent_accessible: true,
      receipts_version: 1,
      facts: [
        {
          type: "capacity",
          value: "27 guest rooms",
          receipt: {
            quote,
            start: 0,
            end: quote.length,
            url: PAGE,
            read_at: "2027-01-01T08:00:00Z",
            extractor: "example-extract/1",
            content_hash: computeContentHash(text),
          },
        },
      ],
    },
  });
  const files: Record<string, [string, string]> = {
    "/rooms": [`<html><body>${pageText}</body></html>`, "text/html"],
    "/rooms.md": [serializeACO(aco.frontmatter, aco.body), "text/markdown"],
  };
  return (url: string, headers: Record<string, string> = {}) =>
    handleWithACP(new Request(url, { headers }), {
      fetchPage: async (request) => {
        const file = files[new URL(request.url).pathname];
        return file
          ? new Response(file[0], { headers: { "content-type": file[1] } })
          : new Response("", { status: 404 });
      },
    });
}

/** The reader's steps 1 to 3, from the draft and nothing else. */
async function read(get: Awaited<ReturnType<typeof publisher>>) {
  const page = await get(PAGE);
  expect(page.headers.get("content-type")).toContain("text/html");
  const link = page.headers.get("link")?.match(/<([^>]+)>; rel="alternate"; type="text\/markdown"/)?.[1];
  const response = await get(new URL(link as string, PAGE).href);
  return { response, ...parseACO(await response.text()) };
}

const recheck = (frontmatter: Record<string, unknown>, pageText: string) =>
  recheckReceipts(
    (frontmatter["facts"] as { receipt: Receipt }[]).map((f) => f.receipt),
    { fetchPage: async () => ({ text: pageText, url: PAGE }) }
  );

it("a reader finds, validates and rechecks an object from the page address alone", async () => {
  const { response, frontmatter } = await read(await publisher());
  expect(response.headers.get("content-type")).toContain("text/markdown");
  expect(response.headers.get("link")).toContain(`<${PAGE}>; rel="canonical"`);
  expect(frontmatter["object_type"]).toBe("aco");
  expect(validateACO(frontmatter).valid).toBe(true);
  // The reader's extractor is not the publisher's, so the best answer is still_stated.
  expect((await recheck(frontmatter, text)).map((r) => r.status)).toEqual(["still_stated"]);
});

it("the reader does not confirm a fact the page no longer states", async () => {
  const { frontmatter } = await read(await publisher());
  expect((await recheck(frontmatter, text.replace("27", "28"))).map((r) => r.status)).toEqual(["cannot_check"]);
});

it("the page's own address answers with the object when Markdown is asked for", async () => {
  const response = await (await publisher())(PAGE, { accept: "text/markdown" });
  expect(response.headers.get("vary")).toContain("Accept");
  expect(parseACO(await response.text()).frontmatter["object_type"]).toBe("aco");
});

it.each([
  ["text/markdown", true],
  ["text/markdown, text/html", true],
  ["text/html;q=0.5, text/markdown", true],
  ["text/html, text/markdown;q=0.5", false],
  ["text/html;q=0, text/markdown;q=0", false],
  ["text/markdown;q=0", false],
  ["*/*", false],
])("Accept: %s", (accept, expected) => expect(prefersMarkdown(accept)).toBe(expected));
