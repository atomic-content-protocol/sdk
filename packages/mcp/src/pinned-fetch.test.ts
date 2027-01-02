import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pinnedFetch } from "./pinned-fetch.js";

// The transport is https. Here it speaks http to a local server, so no certificate is needed.
const target = vi.hoisted(() => ({ port: 0 }));
vi.mock("node:https", async () => {
  const { request } = await vi.importActual<typeof import("node:http")>("node:http");
  return {
    request: (_url: string, options: object, done: never) =>
      request({ ...options, lookup: undefined, host: "127.0.0.1", port: target.port }, done),
  };
});

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

async function serve(handler: Parameters<typeof createServer>[1]) {
  server = createServer(handler as never);
  await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
  target.port = (server.address() as AddressInfo).port;
}

const open = () => new AbortController().signal;

describe("pinnedFetch", () => {
  it.each([
    ["gzip", gzipSync],
    ["br", brotliCompressSync],
    ["identity", (text: string) => text],
  ] as const)("reads a %s body, its headers and its status", async (encoding, pack) => {
    await serve((req, res) => {
      res.writeHead(404, { "content-encoding": encoding, link: ["<a>", "<b>"], "x-agent": req.headers["user-agent"] });
      res.end(pack("Příliš žluťoučký"));
    });
    const res = await pinnedFetch(open())("https://inn.test/", { headers: { "User-Agent": "ACP" } });
    expect([res.status, res.headers.get("link"), res.headers.get("x-agent")]).toEqual([404, "<a>, <b>", "ACP"]);
    expect(await res.text()).toBe("Příliš žluťoučký");
  });

  it("does not follow a redirect itself", async () => {
    await serve((_req, res) => res.writeHead(302, { location: "https://10.0.0.1/" }).end());
    const res = await pinnedFetch(open())("https://inn.test/");
    expect([res.status, res.headers.get("location")]).toEqual([302, "https://10.0.0.1/"]);
  });

  it("stops a slow body at the deadline, and starts nothing after it", async () => {
    let asked = 0;
    await serve((_req, res) => {
      asked++;
      res.write("slow");
    });
    const fetch = pinnedFetch(AbortSignal.timeout(100));
    const res = await fetch("https://inn.test/");
    await expect(res.text()).rejects.toThrow();
    await expect(fetch("https://inn.test/")).rejects.toThrow();
    expect(asked).toBe(1);
  });
});
