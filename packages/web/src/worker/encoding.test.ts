import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toEvent } from "./posthog.js";
import { type Hit, handleWithACP } from "./serve.js";

// `fetch` decompresses what an origin sends but leaves its headers alone, so a real origin is needed
// here: a hand-made Response would not show headers that describe bytes the client never gets.

const aco = `---\nobject_type: "aco"\nsource_url: "https://live.test/about/"\n---\n${"Čaj and bread. ".repeat(200)}`;
const size = Buffer.byteLength(aco);

describe.each([true, false])("an ACO from an origin, gzip: %s", (gzip) => {
  let server: Server;
  let origin: string;
  const sent = gzip ? gzipSync(aco) : Buffer.from(aco);

  beforeAll(async () => {
    server = createServer((request, response) => {
      response.writeHead(200, {
        "content-type": "text/markdown",
        "content-length": sent.length,
        "cache-control": "max-age=60",
        etag: '"v1"',
        ...(gzip ? { "content-encoding": "gzip" } : {}),
      });
      response.end(request.method === "HEAD" ? undefined : sent);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((done) => server.close(done)));

  const get = async (path: string, init: RequestInit = {}) => {
    let hit: Hit | undefined;
    const response = await handleWithACP(new Request(`${origin}${path}`, init), {
      fetchPage: (request) => fetch(request),
      onHit: (h) => {
        hit = h;
      },
      trackHumans: true,
    });
    return { response, hit: hit as Hit, body: await response.text() };
  };
  // Uncompressed bytes are the origin's own, so its strong ETag still names them.
  const etag = gzip ? 'W/"v1"' : '"v1"';

  it("describes the bytes it sends at the .md address", async () => {
    const { response, body, hit } = await get("/about.md");
    expect(body).toBe(aco);
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("content-length")).toBe(String(size));
    expect(response.headers.get("etag")).toBe(etag);
    expect(response.headers.get("cache-control")).toBe("max-age=60");
    expect(toEvent(hit).properties.bytes_served).toBe(size);
  });

  it("answers HEAD with GET's headers and no body", async () => {
    const [head, full] = [await get("/about.md", { method: "HEAD" }), await get("/about.md")];
    expect(head.body).toBe("");
    const headers = (response: Response) => {
      const all: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        if (name !== "date") all[name] = value;
      });
      return all;
    };
    expect(headers(head.response)).toEqual(headers(full.response));
    expect(headers(head.response).link).toContain(`<${origin}/about/>; rel="canonical"`);
  });

  it("describes the bytes it sends when Markdown is asked for at the page's address", async () => {
    const { response, body } = await get("/about/", { headers: { accept: "text/markdown" } });
    expect(body).toBe(aco);
    expect(response.headers.get("content-encoding")).toBeNull();
    // Streamed through, so the length is only known when the origin's still holds.
    expect(response.headers.get("content-length")).toBe(gzip ? null : String(size));
    expect(response.headers.get("etag")).toBe(etag);
  });
});
