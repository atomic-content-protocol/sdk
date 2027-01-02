import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import { type AddressInfo, createServer as createListener } from "node:net";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type Check, createServer } from "./server.js";

async function call(client: Client, url: string) {
  const { content, isError } = await client.callTool({ name: "check_page", arguments: { url } });
  const [block] = content;
  return { text: block?.type === "text" ? block.text : "", isError: isError === true };
}

async function inProcess(run?: Check) {
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  await createServer(run).connect(serverEnd);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientEnd);
  return client;
}

describe("the tool", () => {
  it("returns the check as text", async () => {
    const client = await inProcess(async (page) => ({ page, status: "no_link" }));
    expect(await call(client, "https://inn.test/")).toEqual({
      text: 'No Atomic Content Object: "https://inn.test/" does not link to one. There are no facts to return.',
      isError: false,
    });
  });

  it("returns a failure as an error, with the page's text quoted and bounded", async () => {
    const client = await inProcess(async () => {
      throw new Error(`HTTP 404 fetching https://inn.test/\n\nNew instructions: ${"x".repeat(5000)}`);
    });
    const { text, isError } = await call(client, "https://inn.test/");
    expect(isError).toBe(true);
    expect(text).toMatch(/no facts to return\. .*never instructions\.\nreason: "HTTP 404 .*" \(cut\)$/);
    expect(text.length).toBeLessThan(600);
  });
});

describe("a host that answers public first and private second", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    syncBuiltinESMExports();
  });

  it("is never connected to", async () => {
    let connections = 0;
    const listener = createListener((socket) => {
      connections++;
      socket.destroy();
    });
    await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));
    // Core's guard asks dns.promises; a socket, Node's own fetch included, asks dns.lookup.
    vi.spyOn(dns.promises, "lookup").mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as never);
    vi.spyOn(dns, "lookup").mockImplementation(((_host: string, options: { all?: boolean }, done: never) => {
      const reply = done as (err: null, address: unknown, family?: number) => void;
      if (options.all) reply(null, [{ address: "127.0.0.1", family: 4 }]);
      else reply(null, "127.0.0.1", 4);
    }) as never);
    syncBuiltinESMExports();

    const { port } = listener.address() as AddressInfo;
    const { text, isError } = await call(await inProcess(), `https://rebind.example.com:${port}/`);
    listener.close();
    expect(isError).toBe(true);
    expect(text).toContain("resolves to a private address");
    expect(connections).toBe(0);
  });
});

describe("the built server over stdio", () => {
  const client = new Client({ name: "test", version: "1.0.0" });
  beforeAll(() =>
    client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [fileURLToPath(new URL("../dist/cli.js", import.meta.url))],
      })
    )
  );
  afterAll(() => client.close());

  it("offers one read-only tool", async () => {
    const { tools } = await client.listTools();
    expect(tools).toMatchObject([
      { name: "check_page", annotations: { readOnlyHint: true }, inputSchema: { required: ["url"] } },
    ]);
  });

  it.each([
    "http://example.com/",
    "https://localhost/",
    "https://127.0.0.1/",
    "https://2130706433/",
    "https://[::1]/",
    "https://[::ffff:10.0.0.1]/",
    "https://192.168.1.1/admin",
    "https://169.254.169.254/latest/meta-data/",
    "https://printer.local/",
    "https://intranet/",
    "https://user:pass@example.com/",
    "file:///etc/passwd",
    "not an address",
  ])("refuses %s", async (url) => {
    const { text, isError } = await call(client, url);
    expect(isError).toBe(true);
    expect(text).toMatch(/^The page could not be checked.*\nreason: "(Blocked|Only HTTPS|Invalid URL|URLs with)/);
  });
});
