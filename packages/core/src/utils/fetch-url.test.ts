import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createACO } from "../index.js";
import { FetchError, ValidationError } from "./errors.js";
import {
  extractPageFromHtml,
  fetchBodyForUrl,
  fetchPageForUrl,
  isBlockedAddress,
  isExtractionTooThin,
} from "./fetch-url.js";

const AUTHOR = { id: "test", name: "Test" };

// ---------------------------------------------------------------------------
// DNS mock — fetchBodyForUrl resolves hostnames before fetching so hostnames
// pointing at private IPs are refused. Default every lookup to a public IP;
// individual tests override via `mockDns`.
// ---------------------------------------------------------------------------

const dnsLookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns", () => ({ promises: { lookup: dnsLookup } }));

function mockDns(addresses: string[]) {
  dnsLookup.mockResolvedValue(addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })));
}

beforeEach(() => {
  dnsLookup.mockReset();
  mockDns(["93.184.216.34"]);
});

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

/**
 * A paragraph long enough to clear MIN_FETCHED_BODY_CHARS, so fixtures that
 * mean "the fetch worked" actually look like a page that extracted properly.
 * A twelve-character fixture is a failed extraction under the thin-body guard,
 * which is the whole point of that guard.
 */
const REAL_ARTICLE_TEXT = [
  "Content here.",
  "Durable Objects give a Cloudflare Worker single-threaded stateful coordination",
  "backed by SQLite storage and alarms, which makes them a good fit for multiplayer",
  "presence, per-room chat state and rate limiters that must be exact rather than",
  "approximate. This paragraph exists so the fixture clears the minimum extracted",
  "body length and represents a page whose article content was genuinely recovered",
  "rather than a bot wall or a script-only shell that yielded nothing but a title.",
].join(" ");

function mockFetch(
  html: string,
  status = 200,
  headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" }
) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (h: string) => headers[h.toLowerCase()] ?? null },
      text: async () => html,
    })
  );
}

/**
 * Mirror Node's real failure shape: `fetch` rejects with a TypeError whose
 * `cause` carries the errno. A second helper keeps the legacy top-level shape.
 */
function mockNetworkError(code: string) {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockRejectedValue(new TypeError("fetch failed", { cause: Object.assign(new Error(`mock: ${code}`), { code }) }))
  );
}

function mockNetworkErrorTopLevel(code: string) {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Object.assign(new Error(`mock: ${code}`), { code })));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// 1. SSRF validation
// ---------------------------------------------------------------------------

describe("fetchBodyForUrl — SSRF validation", () => {
  it("throws ValidationError for http:// URL", async () => {
    await expect(fetchBodyForUrl("http://example.com")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for ftp:// URL", async () => {
    await expect(fetchBodyForUrl("ftp://example.com/file")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for a non-parseable string", async () => {
    await expect(fetchBodyForUrl("not-a-url")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for localhost", async () => {
    await expect(fetchBodyForUrl("https://localhost/anything")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for 127.0.0.1", async () => {
    await expect(fetchBodyForUrl("https://127.0.0.1/")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for ::1 (IPv6 loopback)", async () => {
    await expect(fetchBodyForUrl("https://[::1]/")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for 169.254.x.x (link-local)", async () => {
    await expect(fetchBodyForUrl("https://169.254.169.254/latest/meta-data")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for 10.x.x.x (RFC 1918 class A)", async () => {
    await expect(fetchBodyForUrl("https://10.0.0.1/admin")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for 192.168.x.x (RFC 1918 class C)", async () => {
    await expect(fetchBodyForUrl("https://192.168.1.50/")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for 172.16.x.x (RFC 1918 class B)", async () => {
    await expect(fetchBodyForUrl("https://172.16.0.1/")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for 172.31.x.x (RFC 1918 class B upper)", async () => {
    await expect(fetchBodyForUrl("https://172.31.255.255/")).rejects.toBeInstanceOf(ValidationError);
  });

  it("does NOT block 172.15.x.x (just outside RFC 1918 range)", async () => {
    mockFetch("<html><body>ok</body></html>");
    // Should not throw ValidationError (may throw FetchError from mock, but not SSRF)
    const err = await fetchBodyForUrl("https://172.15.0.1/").catch((e) => e);
    expect(err).not.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for *.local domain", async () => {
    await expect(fetchBodyForUrl("https://my-service.local/")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for *.internal domain", async () => {
    await expect(fetchBodyForUrl("https://api.server.internal/")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError for metadata.google.internal", async () => {
    await expect(fetchBodyForUrl("https://metadata.google.internal/")).rejects.toBeInstanceOf(ValidationError);
  });

  it.each([
    ["https://127.0.0.2/", "loopback /8 beyond .1"],
    ["https://0.0.0.0/", "unspecified"],
    ["https://100.100.100.200/", "shared address space 100.64/10"],
    ["https://[::ffff:127.0.0.1]/", "IPv4-mapped loopback"],
    ["https://[::ffff:10.0.0.1]/", "IPv4-mapped RFC 1918"],
    ["https://[fe80::1]/", "IPv6 link-local"],
    ["https://[fd00::1]/", "IPv6 unique local"],
    ["https://[64:ff9b::7f00:1]/", "NAT64-wrapped loopback"],
    ["https://localhost./", "trailing-dot localhost"],
    ["https://LOCALHOST/", "uppercase localhost"],
    ["https://intranet/", "single-label hostname"],
    ["https://user:pw@example.com/", "embedded credentials"],
    ["https://foo.localhost/", ".localhost suffix"],
  ])("throws ValidationError for %s (%s)", async (url) => {
    await expect(fetchBodyForUrl(url)).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError when the hostname resolves to a private IP", async () => {
    mockDns(["10.1.2.3"]);
    mockFetch("<p>hi</p>");
    await expect(fetchBodyForUrl("https://evil.example.com")).rejects.toBeInstanceOf(ValidationError);
  });

  it("throws ValidationError when ANY resolved address is private", async () => {
    mockDns(["93.184.216.34", "169.254.169.254"]);
    mockFetch("<p>hi</p>");
    await expect(fetchBodyForUrl("https://mixed.example.com")).rejects.toBeInstanceOf(ValidationError);
  });

  it("maps a DNS failure to FetchError (permanent, ENOTFOUND)", async () => {
    dnsLookup.mockRejectedValue(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }));
    const err = await fetchBodyForUrl("https://nope.example.com").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).permanent).toBe(true);
    expect((err as FetchError).networkCode).toBe("ENOTFOUND");
  });

  it("does not consult DNS for literal public IPs", async () => {
    mockFetch("<p>hi</p>");
    await fetchBodyForUrl("https://93.184.216.34/");
    expect(dnsLookup).not.toHaveBeenCalled();
  });

  it("does not throw for a valid HTTPS URL", async () => {
    mockFetch("<html><body>Hello</body></html>");
    await expect(fetchBodyForUrl("https://example.com")).resolves.toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// 2. HTTP error mapping
// ---------------------------------------------------------------------------

describe("fetchBodyForUrl — HTTP error mapping", () => {
  it("404 → FetchError with permanent: true, networkCode: HTTP_404", async () => {
    mockFetch("Not Found", 404);
    const err = await fetchBodyForUrl("https://example.com").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).permanent).toBe(true);
    expect((err as FetchError).networkCode).toBe("HTTP_404");
  });

  it("403 → FetchError with permanent: true, networkCode: HTTP_403", async () => {
    mockFetch("Forbidden", 403);
    const err = await fetchBodyForUrl("https://example.com").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).permanent).toBe(true);
    expect((err as FetchError).networkCode).toBe("HTTP_403");
  });

  it("500 → FetchError with permanent: false, networkCode: HTTP_500", async () => {
    mockFetch("Server Error", 500);
    const err = await fetchBodyForUrl("https://example.com").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).permanent).toBe(false);
    expect((err as FetchError).networkCode).toBe("HTTP_500");
  });

  it("503 → FetchError with permanent: false, networkCode: HTTP_503", async () => {
    mockFetch("Unavailable", 503);
    const err = await fetchBodyForUrl("https://example.com").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).permanent).toBe(false);
    expect((err as FetchError).networkCode).toBe("HTTP_503");
  });
});

// ---------------------------------------------------------------------------
// 3. Network error mapping
// ---------------------------------------------------------------------------

describe("fetchBodyForUrl — network error mapping", () => {
  it.each([["ENOTFOUND"], ["ECONNREFUSED"], ["EAI_AGAIN"]])(
    "%s → FetchError with permanent: true and networkCode set",
    async (code) => {
      mockNetworkError(code);
      const err = await fetchBodyForUrl("https://example.com").catch((e) => e);
      expect(err).toBeInstanceOf(FetchError);
      expect((err as FetchError).permanent).toBe(true);
      expect((err as FetchError).networkCode).toBe(code);
    }
  );

  it.each([["ETIMEDOUT"], ["ECONNRESET"], ["EPIPE"]])(
    "%s → FetchError with permanent: false and networkCode set",
    async (code) => {
      mockNetworkError(code);
      const err = await fetchBodyForUrl("https://example.com").catch((e) => e);
      expect(err).toBeInstanceOf(FetchError);
      expect((err as FetchError).permanent).toBe(false);
      expect((err as FetchError).networkCode).toBe(code);
    }
  );

  it("also reads a top-level errno code (non-Node fetch implementations)", async () => {
    mockNetworkErrorTopLevel("ECONNREFUSED");
    const err = await fetchBodyForUrl("https://example.com").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).permanent).toBe(true);
    expect((err as FetchError).networkCode).toBe("ECONNREFUSED");
  });

  it("a hard network failure with no errno → FetchError with permanent: false (no networkCode)", async () => {
    // Simulate what happens when redirect: "error" causes fetch to throw
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const err = await fetchBodyForUrl("https://example.com").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).permanent).toBe(false);
    expect((err as FetchError).networkCode).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 4. HTML extraction
// ---------------------------------------------------------------------------

describe("fetchBodyForUrl — HTML extraction", () => {
  it("prefers <article> content over <main>", async () => {
    mockFetch(`<html><body>
      <main>Main content</main>
      <article>Article content</article>
    </body></html>`);
    const result = await fetchBodyForUrl("https://example.com");
    expect(result).toContain("Article content");
    expect(result).not.toContain("Main content");
  });

  it("falls back to <main> when no <article>", async () => {
    mockFetch(`<html><body>
      <main>Main content</main>
    </body></html>`);
    const result = await fetchBodyForUrl("https://example.com");
    expect(result).toContain("Main content");
  });

  it("falls back to <body> when no <article> or <main>", async () => {
    mockFetch(`<html><body>Body only content</body></html>`);
    const result = await fetchBodyForUrl("https://example.com");
    expect(result).toContain("Body only content");
  });

  it("strips <script> content", async () => {
    mockFetch(`<html><body><script>alert('xss')</script>Real content</body></html>`);
    const result = await fetchBodyForUrl("https://example.com");
    expect(result).not.toContain("alert");
    expect(result).toContain("Real content");
  });

  it("strips <style> content", async () => {
    mockFetch(`<html><body><style>.foo { color: red; }</style>Real content</body></html>`);
    const result = await fetchBodyForUrl("https://example.com");
    expect(result).not.toContain("color");
    expect(result).toContain("Real content");
  });

  it("strips <nav>, <footer>, <header>, <aside> content", async () => {
    mockFetch(`<html><body>
      <nav>Navigation links</nav>
      <header>Site header</header>
      <aside>Sidebar</aside>
      <main>Core article text</main>
      <footer>Footer text</footer>
    </body></html>`);
    const result = await fetchBodyForUrl("https://example.com");
    expect(result).toContain("Core article text");
    expect(result).not.toContain("Navigation links");
    expect(result).not.toContain("Site header");
    expect(result).not.toContain("Sidebar");
    expect(result).not.toContain("Footer text");
  });

  it("strips <noscript> and <iframe> content", async () => {
    mockFetch(`<html><body>
      <noscript>Please enable JS</noscript>
      <iframe src="ad.html">Ad frame</iframe>
      <main>Real content</main>
    </body></html>`);
    const result = await fetchBodyForUrl("https://example.com");
    expect(result).toContain("Real content");
    expect(result).not.toContain("Please enable JS");
  });

  it("normalises multiple whitespace to single space", async () => {
    mockFetch(`<html><body><main>  word1   word2  </main></body></html>`);
    const result = await fetchBodyForUrl("https://example.com");
    expect(result).toBe("word1 word2");
  });
});

// ---------------------------------------------------------------------------
// 5. SPA fallback
// ---------------------------------------------------------------------------

describe("fetchBodyForUrl — SPA fallback", () => {
  it("returns og:title — meta description — url when body is empty", async () => {
    mockFetch(`<html>
      <head>
        <meta property="og:title" content="My Article"/>
        <meta name="description" content="A great read"/>
      </head>
      <body><div id="app"></div></body>
    </html>`);
    const result = await fetchBodyForUrl("https://example.com/article");
    expect(result).toBe("My Article — A great read — https://example.com/article");
  });

  it("uses <title> when og:title absent", async () => {
    mockFetch(`<html>
      <head><title>Page Title</title></head>
      <body><div id="app"></div></body>
    </html>`);
    const result = await fetchBodyForUrl("https://example.com/page");
    expect(result).toContain("Page Title");
    expect(result).toContain("https://example.com/page");
  });

  it("falls back to just the URL when no title or description tags present", async () => {
    mockFetch(`<html><body><div id="app"></div></body></html>`);
    const result = await fetchBodyForUrl("https://example.com/spa");
    expect(result).toBe("https://example.com/spa");
  });

  it("handles single-quoted og:title attribute", async () => {
    mockFetch(`<html>
      <head>
        <meta property='og:title' content='Single Quote Title'/>
      </head>
      <body><div id="app"></div></body>
    </html>`);
    const result = await fetchBodyForUrl("https://example.com/sq");
    expect(result).toContain("Single Quote Title");
  });

  it("handles reversed attribute order (content before property)", async () => {
    mockFetch(`<html>
      <head>
        <meta content="Reversed Order" property="og:title"/>
        <meta content="Reversed desc" name="description"/>
      </head>
      <body><div id="app"></div></body>
    </html>`);
    const result = await fetchBodyForUrl("https://example.com/rev");
    expect(result).toBe("Reversed Order — Reversed desc — https://example.com/rev");
  });
});

// ---------------------------------------------------------------------------
// 5b. Content-Type and Content-Length guards
// ---------------------------------------------------------------------------

describe("fetchBodyForUrl — response guards", () => {
  it("throws FetchError (permanent) for non-HTML content-type", async () => {
    mockFetch("binary data", 200, { "content-type": "application/pdf" });
    const err = await fetchBodyForUrl("https://example.com/file.pdf").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).permanent).toBe(true);
    expect((err as FetchError).networkCode).toBe("NON_HTML_CONTENT");
  });

  it("allows text/plain content-type", async () => {
    mockFetch("plain text content", 200, { "content-type": "text/plain" });
    const result = await fetchBodyForUrl("https://example.com/text");
    expect(result).toContain("plain text content");
  });

  it("allows application/xhtml+xml content-type", async () => {
    mockFetch("<html><body>XHTML content</body></html>", 200, {
      "content-type": "application/xhtml+xml",
    });
    const result = await fetchBodyForUrl("https://example.com/xhtml");
    expect(result).toContain("XHTML content");
  });

  it("allows missing content-type (some servers omit it)", async () => {
    mockFetch("<html><body>No CT header</body></html>", 200, {});
    const result = await fetchBodyForUrl("https://example.com/noct");
    expect(result).toContain("No CT header");
  });

  it("throws FetchError (transient) when Content-Length exceeds 10 MB", async () => {
    mockFetch("body", 200, {
      "content-type": "text/html",
      "content-length": "10000001",
    });
    const err = await fetchBodyForUrl("https://example.com/huge").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).permanent).toBe(false);
    expect((err as FetchError).networkCode).toBe("RESPONSE_TOO_LARGE");
  });

  it("throws FetchError (RESPONSE_TOO_LARGE) when a chunked body exceeds 10 MB without Content-Length", async () => {
    const chunk = new Uint8Array(1_000_000);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 12) controller.close();
        else {
          sent++;
          controller.enqueue(chunk);
        }
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: (h: string) => (h === "content-type" ? "text/html" : null) },
        body: stream,
        text: async () => {
          throw new Error("text() must not be used when body stream is present");
        },
      })
    );
    const err = await fetchBodyForUrl("https://example.com").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).networkCode).toBe("RESPONSE_TOO_LARGE");
  });

  it("reads a streamed body under the cap", async () => {
    const bytes = new TextEncoder().encode("<html><body><p>streamed content</p></body></html>");
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: (h: string) => (h === "content-type" ? "text/html" : null) },
        body: stream,
        text: async () => "unused",
      })
    );
    expect(await fetchBodyForUrl("https://example.com")).toBe("streamed content");
  });

  it("does not throw when Content-Length is exactly at the limit (10 MB)", async () => {
    mockFetch("<html><body>ok</body></html>", 200, {
      "content-type": "text/html",
      "content-length": "10000000",
    });
    const result = await fetchBodyForUrl("https://example.com/ok");
    expect(result).toContain("ok");
  });
});

// ---------------------------------------------------------------------------
// 6. Truncation
// ---------------------------------------------------------------------------

describe("extractPageFromHtml — truncated flag", () => {
  const url = "https://example.com";

  it("is set when maxChars cuts the text, and absent when the text just fits", () => {
    expect(extractPageFromHtml("<p>0123456789</p>", url, { maxChars: 9 }).truncated).toBe(true);
    expect(extractPageFromHtml("<p>0123456789</p>", url, { maxChars: 10 })).not.toHaveProperty("truncated");
  });

  it("is set when the HTML is too long to read whole, even if its text is short", () => {
    const html = `<body><p>Start.</p>${"<i></i>".repeat(50_000)}<p>The end.</p></body>`;
    const page = extractPageFromHtml(html, url);
    expect(page.text).not.toContain("The end.");
    expect(page.truncated).toBe(true);
  });
});

describe("fetchBodyForUrl — truncation", () => {
  it("respects a custom maxChars option", async () => {
    mockFetch(`<html><body>${"x".repeat(500)}</body></html>`);
    const result = await fetchBodyForUrl("https://example.com", { maxChars: 10 });
    expect(result.length).toBe(10);
  });

  it("does not truncate content under the default limit", async () => {
    const content = "Hello world";
    mockFetch(`<html><body>${content}</body></html>`);
    const result = await fetchBodyForUrl("https://example.com");
    expect(result).toBe(content);
  });
});

// ---------------------------------------------------------------------------
// 7. createACO integration
// ---------------------------------------------------------------------------

describe("createACO — url integration", () => {
  it("throws ValidationError when both url and body are provided", async () => {
    await expect(createACO({ url: "https://example.com", body: "manual body", author: AUTHOR })).rejects.toBeInstanceOf(
      ValidationError
    );
  });

  it("throws ValidationError (not degrades) for SSRF url", async () => {
    await expect(createACO({ url: "https://localhost/secret", author: AUTHOR })).rejects.toBeInstanceOf(
      ValidationError
    );
  });

  it("sets source_type to 'link' and source_url when url fetch succeeds", async () => {
    mockFetch(`<html><body><article>${REAL_ARTICLE_TEXT}</article></body></html>`);
    const aco = await createACO({ url: "https://example.com", author: AUTHOR });
    expect(aco.frontmatter["source_type"]).toBe("link");
    expect(aco.frontmatter["source_url"]).toBe("https://example.com");
    expect((aco.frontmatter["fetch_status"] as { ok: boolean }).ok).toBe(true);
    expect(aco.body).toContain("Content here");
  });

  it("preserves explicit source_type when url is provided", async () => {
    mockFetch("<html><body><article>Content</article></body></html>");
    const aco = await createACO({
      url: "https://example.com",
      source_type: "selected_text",
      author: AUTHOR,
    });
    expect(aco.frontmatter["source_type"]).toBe("selected_text");
  });

  it("does not overwrite source_url already in params.frontmatter", async () => {
    mockFetch("<html><body><article>Content</article></body></html>");
    const aco = await createACO({
      url: "https://example.com",
      author: AUTHOR,
      frontmatter: { source_url: "https://original.com" },
    });
    expect(aco.frontmatter["source_url"]).toBe("https://original.com");
  });

  it("degrades gracefully on 404: returns ACO with synthesised body and fetch_status", async () => {
    mockFetch("Not Found", 404);
    const aco = await createACO({
      url: "https://example.com/gone",
      title: "Gone Page",
      author: AUTHOR,
    });
    const status = aco.frontmatter["fetch_status"] as { ok: boolean; permanent: boolean; networkCode: string };
    expect(status.ok).toBe(false);
    expect(status.permanent).toBe(true);
    expect(status.networkCode).toBe("HTTP_404");
    expect(aco.body).toContain("https://example.com/gone");
    expect(aco.body).toContain("Gone Page");
  });

  it("degrades gracefully on 503: fetch_status.permanent is false", async () => {
    mockFetch("Unavailable", 503);
    const aco = await createACO({
      url: "https://example.com",
      author: AUTHOR,
    });
    const status = aco.frontmatter["fetch_status"] as { ok: boolean; permanent: boolean; networkCode: string };
    expect(status.ok).toBe(false);
    expect(status.permanent).toBe(false);
    expect(status.networkCode).toBe("HTTP_503");
  });

  it("degrades gracefully on ENOTFOUND: fetch_status.permanent is true, networkCode set", async () => {
    mockNetworkError("ENOTFOUND");
    const aco = await createACO({
      url: "https://example.com",
      author: AUTHOR,
    });
    const status = aco.frontmatter["fetch_status"] as { ok: boolean; permanent: boolean; networkCode: string };
    expect(status.ok).toBe(false);
    expect(status.permanent).toBe(true);
    expect(status.networkCode).toBe("ENOTFOUND");
  });

  it("fetch_status always wins over caller-supplied frontmatter value", async () => {
    mockFetch(`<html><body><article>${REAL_ARTICLE_TEXT}</article></body></html>`);
    const aco = await createACO({
      url: "https://example.com",
      author: AUTHOR,
      frontmatter: { fetch_status: "caller-override-attempt" },
    });
    // SDK-generated fetch_status should win
    const status = aco.frontmatter["fetch_status"] as { ok: boolean };
    expect(typeof status).toBe("object");
    expect(status.ok).toBe(true);
  });

  it("does not set fetch_status for body-only ACOs", async () => {
    const aco = await createACO({ body: "manual content", author: AUTHOR });
    expect(aco.frontmatter["fetch_status"]).toBeUndefined();
    expect(aco.frontmatter["source_url"]).toBeUndefined();
  });

  it("existing body-only callers are unaffected", async () => {
    const aco = await createACO({ body: "hello", author: AUTHOR });
    expect(aco.body).toBe("hello");
    expect(aco.frontmatter["source_type"]).toBe("manual");
  });
});

// ---------------------------------------------------------------------------
// isBlockedAddress — range table
// ---------------------------------------------------------------------------

describe("isBlockedAddress", () => {
  it.each([
    "0.0.0.0",
    "0.255.255.255",
    "10.0.0.1",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.1",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:192.168.0.1",
    "fc00::1",
    "fdff::1",
    "fe80::1",
    "febf::1",
    "fec0::1",
    "ff02::1",
    "2001:db8::1",
    "64:ff9b::a00:1",
  ])("blocks %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each([
    "8.8.8.8",
    "93.184.216.34",
    "100.63.255.255",
    "100.128.0.0",
    "172.15.255.255",
    "172.32.0.0",
    "1.1.1.1",
    "2606:4700:4700::1111",
    "2a00:1450:4001:80b::200e",
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
  ])("allows %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });

  it("treats non-IP strings as blocked", () => {
    expect(isBlockedAddress("not-an-ip")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// fetchPageForUrl — metadata
// ---------------------------------------------------------------------------

describe("fetchPageForUrl", () => {
  it("returns text plus og:title, og:image and description", async () => {
    mockFetch(`<html><head>
      <title>Fallback &amp; Title</title>
      <meta property="og:title" content="OG Title" />
      <meta property="og:image" content="https://cdn.example.com/img.png" />
      <meta name="description" content="A &quot;desc&quot;" />
    </head><body><article><p>Hello there</p></article></body></html>`);
    const page = await fetchPageForUrl("https://example.com/a");
    expect(page.text).toBe("Hello there");
    expect(page.title).toBe("OG Title");
    expect(page.ogImage).toBe("https://cdn.example.com/img.png");
    expect(page.description).toBe('A "desc"');
    expect(page.url).toBe("https://example.com/a");
  });

  it("falls back to <title> and omits absent metadata", async () => {
    mockFetch("<html><head><title>Only &amp; Title</title></head><body><p>x y</p></body></html>");
    const page = await fetchPageForUrl("https://example.com/b");
    expect(page.title).toBe("Only & Title");
    expect(page).not.toHaveProperty("ogImage");
    expect(page).not.toHaveProperty("description");
  });

  it("fetchBodyForUrl returns the same text", async () => {
    mockFetch("<html><body><main>same text</main></body></html>");
    expect(await fetchBodyForUrl("https://example.com/c")).toBe("same text");
  });
});

// ---------------------------------------------------------------------------
// Adversarial HTML — extraction must stay linear
// ---------------------------------------------------------------------------

describe("fetchPageForUrl — adversarial HTML stays fast", () => {
  const time = async (html: string) => {
    mockFetch(html);
    const t0 = performance.now();
    await fetchPageForUrl("https://example.com/adv");
    return performance.now() - t0;
  };

  it("100k unclosed <script> tags", async () => {
    expect(await time("<script>".repeat(100_000) + "<p>x</p>")).toBeLessThan(1_500);
  });

  it("20k <meta tags plus filler", async () => {
    expect(await time("<meta ".repeat(20_000) + "x".repeat(200_000))).toBeLessThan(1_500);
  });

  it("30k unterminated og:title meta tags", async () => {
    expect(await time('<meta property="og:title" '.repeat(30_000))).toBeLessThan(1_500);
  });

  it("still extracts real metadata and text after the rewrite", async () => {
    mockFetch(`<html><head><title>T</title><meta content="OG" property='og:title'><meta name=description content="D"></head>
      <body><nav>menu</nav><navigation-menu>keep</navigation-menu><script>var x = "<p>not text</p>";</script><article><h1>Hi</h1><p>Body &amp; text</p></article><footer>f</footer></body></html>`);
    const page = await fetchPageForUrl("https://example.com/ok");
    expect(page.title).toBe("OG");
    expect(page.description).toBe("D");
    expect(page.text).toBe("Hi Body & text"); // article zone wins; <navigation-menu> is not <nav>
  });
});

describe("isBlockedAddress — additional IPv6 embeddings", () => {
  it.each([
    "::7f00:1",
    "::a00:1",
    "2002:7f00:1::",
    "2002:a00:1::1",
    "2001:0:53aa:64c:0:1:2:3",
    "100::1",
    "64:ff9b:1::1",
  ])("blocks %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });
  it.each(["2002:801:801::", "2001:4860:4860::8888", "64:ff9b:2::1"])("allows %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Redirects — followed, but every hop re-validated
// ---------------------------------------------------------------------------

/** Mock a redirect chain: each entry is a Location, the last entry is the final HTML page. */
function mockChain(
  hops: Array<{ status?: number; location?: string; html?: string; headers?: Record<string, string> }>
) {
  const seen: string[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string) => {
      seen.push(url);
      const hop = hops[Math.min(i, hops.length - 1)];
      i++;
      if (hop?.location) {
        return Promise.resolve({
          ok: false,
          status: hop.status ?? 308,
          headers: { get: (h: string) => (h.toLowerCase() === "location" ? hop.location : null) },
          body: null,
          text: async () => "",
        });
      }
      const headers = hop?.headers ?? { "content-type": "text/html" };
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: (h: string) => headers[h.toLowerCase()] ?? null },
        body: null,
        text: async () => hop?.html ?? "<html><body><p>done</p></body></html>",
      });
    })
  );
  return seen;
}

describe("fetchPageForUrl — redirects", () => {
  it("follows a redirect and reports the final URL", async () => {
    const seen = mockChain([
      { location: "https://example.com/moved" },
      { html: "<html><head><title>Moved</title></head><body><p>final</p></body></html>" },
    ]);
    const page = await fetchPageForUrl("https://example.com/start");
    expect(page.text).toBe("final");
    expect(page.title).toBe("Moved");
    expect(page.url).toBe("https://example.com/moved");
    expect(seen).toEqual(["https://example.com/start", "https://example.com/moved"]);
  });

  it("resolves a relative Location against the current URL", async () => {
    const seen = mockChain([{ location: "/docs/intro" }, { html: "<html><body><p>ok</p></body></html>" }]);
    const page = await fetchPageForUrl("https://example.com/a/b");
    expect(seen[1]).toBe("https://example.com/docs/intro");
    expect(page.url).toBe("https://example.com/docs/intro");
  });

  it.each([301, 302, 303, 307, 308])("follows a %i", async (status) => {
    mockChain([{ status, location: "https://example.com/final" }, { html: "<html><body><p>x</p></body></html>" }]);
    expect((await fetchPageForUrl("https://example.com/s")).url).toBe("https://example.com/final");
  });

  it("refuses a redirect to a private address (open-redirect SSRF)", async () => {
    mockChain([{ location: "https://169.254.169.254/latest/meta-data/" }]);
    await expect(fetchPageForUrl("https://example.com/evil")).rejects.toBeInstanceOf(ValidationError);
  });

  it("refuses a redirect that downgrades to http", async () => {
    mockChain([{ location: "http://example.com/insecure" }]);
    await expect(fetchPageForUrl("https://example.com/s")).rejects.toBeInstanceOf(ValidationError);
  });

  it("refuses a redirect to a hostname that resolves to a private IP", async () => {
    mockChain([{ location: "https://internal.example.com/x" }]);
    dnsLookup.mockImplementation(async (host: string) =>
      host === "internal.example.com" ? [{ address: "10.0.0.5", family: 4 }] : [{ address: "93.184.216.34", family: 4 }]
    );
    await expect(fetchPageForUrl("https://example.com/s")).rejects.toBeInstanceOf(ValidationError);
  });

  it("gives up after too many hops", async () => {
    mockChain([{ location: "https://example.com/loop" }]);
    const err = await fetchPageForUrl("https://example.com/loop").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).networkCode).toBe("TOO_MANY_REDIRECTS");
  });

  it("rejects an unparseable Location", async () => {
    mockChain([{ location: "http://[::bad::]/x" }]);
    const err = await fetchPageForUrl("https://example.com/s").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).networkCode).toBe("INVALID_REDIRECT");
  });

  it("treats a 3xx without a Location header as the final response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 302,
        headers: { get: () => null },
        body: null,
        text: async () => "",
      })
    );
    const err = await fetchPageForUrl("https://example.com/s").catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).networkCode).toBe("HTTP_302");
  });
});

// ---------------------------------------------------------------------------
// Regression: HTML extraction must return the RIGHT content, not just quickly.
//
// The suite previously proved the extractor was fast on adversarial input and
// never that it returned the correct text. Three defects shipped behind that
// gap; one test per defect.
// ---------------------------------------------------------------------------

describe("extractText — content correctness regressions", () => {
  const ARTICLE_BODY =
    "The ultimate treadmill buying guide. Motor power is measured in continuous horsepower, " +
    "and a running deck shorter than 55 inches will feel cramped for anyone over six feet. " +
    "Incline range, cushioning and belt width matter more than the screen bolted to the console. " +
    "Budget models skimp on the motor first, so check continuous rather than peak horsepower.";

  it("keeps page content after an unclosed element instead of discarding the remainder", async () => {
    // A single unterminated <style> used to drop everything that followed it,
    // so a page whose article sat after the stray tag extracted to nothing.
    mockFetch(`<html><body><style>.a{color:red}<main>${ARTICLE_BODY}</main></body></html>`);
    const text = await fetchBodyForUrl("https://example.com");
    expect(text).toContain("continuous horsepower");
  });

  it("does not truncate a page that front-loads a very large inline stylesheet", async () => {
    // Real failure: a WordPress page carried 276 KB of inline CSS before its
    // article. Capping the RAW html put the entire article past the cut and the
    // extractor returned only the <title>. Stripping must happen first.
    const hugeCss = `<style>${".x{color:red}".repeat(30_000)}</style>`;
    mockFetch(
      `<html><head><title>Treadmill Buying Guide</title></head><body>${hugeCss}<main>${ARTICLE_BODY}</main></body></html>`
    );
    const text = await fetchBodyForUrl("https://example.com");
    expect(text).toContain("continuous horsepower");
    expect(text).not.toMatch(/color:red/);
  });

  it("picks the largest <article>, not the first, so teaser cards cannot win", async () => {
    // Real failure: a treadmill guide's first <article> was a related-post
    // teaser for a meal-replacement review, and the saved ACO summarised Huel.
    const teaser = "<article>Huel Review (2026): Well-Formulated for a Meal-On-The-Go. Read More</article>";
    mockFetch(`<html><body>${teaser}<article>${ARTICLE_BODY}</article></body></html>`);
    const text = await fetchBodyForUrl("https://example.com");
    expect(text).toContain("continuous horsepower");
    expect(text).not.toContain("Huel");
  });

  it("falls back to the body when every semantic zone is a small teaser", async () => {
    // All four <article> elements on the real page were teasers and the actual
    // content sat outside any of them.
    const teasers = ["Huel Review", "Best Vitamin D", "CrossFit At Home"]
      .map((t) => `<article>${t}. Read More</article>`)
      .join("");
    mockFetch(`<html><body>${teasers}<div class="content">${ARTICLE_BODY}</div></body></html>`);
    const text = await fetchBodyForUrl("https://example.com");
    expect(text).toContain("continuous horsepower");
  });

  it("prefers <article> over the <main> that wraps it, so page chrome cannot lead", async () => {
    // <main> is always at least as large as the <article> inside it, so picking
    // whichever zone is biggest chose <main> by a rounding margin and put an
    // icon-font sprite ahead of the article. Only the first few thousand
    // characters ever reach the model, so leading chrome displaces the content.
    const chrome = "facebook instagram pinterest twitter search envelope-o chevron-circle-right ";
    mockFetch(`<html><body><main>${chrome}<article>${ARTICLE_BODY}</article></main></body></html>`);
    const text = await fetchBodyForUrl("https://example.com");
    expect(text.startsWith("The ultimate treadmill buying guide")).toBe(true);
    expect(text).not.toContain("envelope-o");
  });

  it("handles a nested <article> without terminating the parent early", async () => {
    mockFetch(
      `<html><body><article>${ARTICLE_BODY}<article>a pull quote</article> Trailing sentence about decks.</article></body></html>`
    );
    const text = await fetchBodyForUrl("https://example.com");
    expect(text).toContain("continuous horsepower");
    expect(text).toContain("Trailing sentence");
  });

  it("stays linear on near-miss openers that never match a close tag", async () => {
    // Found by ensemble review of this very PR. Recomputing both the opener and
    // closer search on every pass made zone selection quadratic: `<articlez`
    // repeated never matches `</article`, so each of ~40,000 iterations rescanned
    // the whole remainder. Measured at 5.6 s of CPU for one 300 KB page.
    mockFetch(`<html><body><main>${ARTICLE_BODY}</main>${"<articlez ".repeat(33_000)}</body></html>`);
    const started = Date.now();
    const text = await fetchBodyForUrl("https://example.com");
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(text).toContain("continuous horsepower");
  });

  it("stays linear on near-miss <main openers", async () => {
    mockFetch(`<html><body><article>${ARTICLE_BODY}</article>${"<mainz ".repeat(50_000)}</body></html>`);
    const started = Date.now();
    const text = await fetchBodyForUrl("https://example.com");
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(text).toContain("continuous horsepower");
  });

  it("ignores a commented-out <article> rather than letting it corrupt nesting", async () => {
    // A commented placeholder counted as a real opener, so depth never returned
    // to zero, no zone ever closed, and selection fell through to returning the
    // rest of the document — including text the page had deliberately hidden.
    mockFetch(
      `<html><body><!-- <article>hidden placeholder text</article> --><article>${ARTICLE_BODY}</article></body></html>`
    );
    const text = await fetchBodyForUrl("https://example.com");
    expect(text).toContain("continuous horsepower");
    expect(text).not.toContain("hidden placeholder");
  });

  it("prefers a truncated trailing article over a smaller completed teaser", async () => {
    // The real article's closing tag can fall past the extraction cap. The
    // trailing candidate must still beat a completed teaser on size.
    mockFetch(`<html><body><article>Teaser. Read more.</article><article>${ARTICLE_BODY}`);
    const text = await fetchBodyForUrl("https://example.com");
    expect(text).toContain("continuous horsepower");
  });

  it("stays linear when a page carries thousands of unclosed openers", async () => {
    // The unclosed-tag path now continues scanning rather than bailing out, so
    // it must latch the missing close or it reintroduces the quadratic DoS.
    mockFetch(`<html><body><main>${ARTICLE_BODY}</main>${"<script src=x ".repeat(50_000)}</body></html>`);
    const started = Date.now();
    const text = await fetchBodyForUrl("https://example.com");
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(text).toContain("continuous horsepower");
  });
});

describe("isExtractionTooThin", () => {
  const LONG = "word ".repeat(200);

  it("flags a body below the minimum", () => {
    expect(isExtractionTooThin("Treadmill Buying Guide (2026) | Garage Gym Reviews")).toBe(true);
  });

  it("accepts a real article", () => {
    expect(isExtractionTooThin(LONG)).toBe(false);
  });

  it("flags a body that is only the page title repeated", () => {
    const title = "Treadmill Buying Guide";
    expect(isExtractionTooThin(`${title} ${title}`, title)).toBe(true);
  });

  it("flags a body that is the title repeated many times", () => {
    // A single-occurrence replace left the other 39 copies in place, so the
    // body cleared the floor and the check never fired.
    const title = "Treadmill Buying Guide";
    expect(isExtractionTooThin(`${title} `.repeat(40), title)).toBe(true);
  });

  it("does not flag a long body merely because it starts with the title", () => {
    expect(isExtractionTooThin(`Treadmill Buying Guide ${LONG}`, "Treadmill Buying Guide")).toBe(false);
  });

  it("marks a thin fetched page as a permanent fetch failure on the ACO", async () => {
    mockFetch("<html><head><title>Bot wall</title></head><body><main>Please enable JavaScript.</main></body></html>");
    const aco = await createACO({ url: "https://example.com", author: AUTHOR });
    const status = aco.frontmatter["fetch_status"] as { ok: boolean; permanent: boolean; networkCode: string };
    expect(status.ok).toBe(false);
    expect(status.permanent).toBe(true);
    expect(status.networkCode).toBe("EXTRACTION_TOO_THIN");
  });

  it("does NOT gate a short body the caller supplied directly", async () => {
    // Only fetched content is gated. A one-line note is legitimate.
    const aco = await createACO({ body: "Check the Q3 numbers.", source_type: "manual", author: AUTHOR });
    expect(aco.frontmatter["fetch_status"]).toBeUndefined();
    expect(aco.body).toBe("Check the Q3 numbers.");
  });
});

// ---------------------------------------------------------------------------
// HTML entities — decoded once, after tag stripping (LAB-1849)
// ---------------------------------------------------------------------------

describe("extractPageFromHtml — HTML entities", () => {
  // Every entity measured in 50 real pages fetched with 0.3.2.
  const html = `<html><head>
    <title>Drill Surf &amp; Skate &#8211; Shop</title>
    <meta name="description" content="Full Mile Beer Company &amp; Kitchen&#x27;s &quot;menu&quot;&nbsp;&rarr; now" />
  </head><body><article>
    <p>She said &quot;hello&quot; &amp; left. It&#x27;s fine&nbsp;today.</p>
    <p>Don&#8217;t compare 1 &lt; 2 &gt; 0.&#32;Next&#32;&#8594; step &#8211; done.</p>
    <p>Brand&reg; and the author&rsquo;s note.</p>
  </article></body></html>`;

  it("leaves no named, decimal or hex entity in text, title or description", () => {
    const page = extractPageFromHtml(html, "https://example.com/e");
    const entity = /&(?:[A-Za-z][A-Za-z0-9]*|#\d+|#[xX][0-9a-fA-F]+);/;
    expect(page.text).not.toMatch(entity);
    expect(page.title).not.toMatch(entity);
    expect(page.description).not.toMatch(entity);
  });

  it("decodes each measured entity to its character", () => {
    const page = extractPageFromHtml(html, "https://example.com/e");
    expect(page.text).toBe(
      'She said "hello" & left. It\'s fine today. Don\u2019t compare 1 < 2 > 0. Next \u2192 step \u2013 done. Brand\u00ae and the author\u2019s note.'
    );
    expect(page.title).toBe("Drill Surf & Skate \u2013 Shop");
    expect(page.description).toBe('Full Mile Beer Company & Kitchen\'s "menu" \u2192 now');
  });

  it("turns encoded markup into literal text and never parses it as HTML", () => {
    const page = extractPageFromHtml(
      "<html><body><article><p>Use &lt;script&gt;alert(1)&lt;/script&gt; and &lt;b&gt;bold&lt;/b&gt;.</p></article></body></html>",
      "https://example.com/s"
    );
    expect(page.text).toBe("Use <script>alert(1)</script> and <b>bold</b>.");
  });

  it("decodes once: a double-encoded entity keeps one level of encoding", () => {
    const page = extractPageFromHtml(
      "<html><body><p>&amp;lt;p&amp;gt; and &amp;amp;</p></body></html>",
      "https://example.com/d"
    );
    expect(page.text).toBe("&lt;p&gt; and &amp;");
  });

  it("decodes the SPA fallback built from meta tags", () => {
    const page = extractPageFromHtml(
      '<html><head><title>Caf&eacute; &amp; Bar</title><meta name="description" content="It&#8217;s open"></head><body></body></html>',
      "https://example.com/spa"
    );
    expect(page.text).toBe("Caf\u00e9 & Bar \u2014 It\u2019s open \u2014 https://example.com/spa");
  });
});

// ---------------------------------------------------------------------------
// Fallback fetcher (LAB-1855)
// ---------------------------------------------------------------------------

describe("fetchPageForUrl — fallback", () => {
  const RENDERED = `<html><head><title>Rendered</title></head><body><article><p>${REAL_ARTICLE_TEXT}</p></article></body></html>`;
  const THIN = "<html><head><title>Shell</title></head><body><div id=root>Loading</div></body></html>";
  const fallbackReturning = (html: string, url?: string) =>
    vi.fn().mockResolvedValue(url === undefined ? { html } : { html, url });

  it("uses the fallback when the plain fetch extracts too thin", async () => {
    mockFetch(THIN);
    const fallback = fallbackReturning(RENDERED);
    const page = await fetchPageForUrl("https://example.com/app", { fallback });
    expect(fallback).toHaveBeenCalledWith("https://example.com/app");
    expect(page.text).toContain("Durable Objects");
    expect(page.fetchedWith).toBe("fallback");
  });

  it.each([403, 429, 999])("uses the fallback when the plain fetch gets HTTP %i", async (status) => {
    mockFetch("blocked", status);
    const fallback = fallbackReturning(RENDERED);
    const page = await fetchPageForUrl("https://example.com/walled", { fallback });
    expect(fallback).toHaveBeenCalledOnce();
    expect(page.fetchedWith).toBe("fallback");
  });

  it("does not call the fallback for a good page, and says the plain fetch made it", async () => {
    mockFetch(RENDERED);
    const fallback = fallbackReturning("<p>never</p>");
    const page = await fetchPageForUrl("https://example.com/ok", { fallback });
    expect(fallback).not.toHaveBeenCalled();
    expect(page.fetchedWith).toBe("fetch");
  });

  it("does not call the fallback for a DNS failure or a 404", async () => {
    const fallback = fallbackReturning(RENDERED);
    mockNetworkError("ENOTFOUND");
    await expect(fetchPageForUrl("https://example.com/gone", { fallback })).rejects.toBeInstanceOf(FetchError);
    mockFetch("missing", 404);
    await expect(fetchPageForUrl("https://example.com/missing", { fallback })).rejects.toMatchObject({
      networkCode: "HTTP_404",
    });
    expect(fallback).not.toHaveBeenCalled();
  });

  it("does not call the fallback for a redirect loop", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 302,
        headers: { get: (h: string) => (h.toLowerCase() === "location" ? "https://example.com/loop" : null) },
        body: { cancel: async () => undefined },
        text: async () => "",
      })
    );
    const fallback = fallbackReturning(RENDERED);
    await expect(fetchPageForUrl("https://example.com/loop", { fallback })).rejects.toMatchObject({
      networkCode: "TOO_MANY_REDIRECTS",
    });
    expect(fallback).not.toHaveBeenCalled();
  });

  it("never hands a private address to the fallback", async () => {
    mockDns(["10.0.0.7"]);
    mockFetch(THIN);
    const fallback = fallbackReturning(RENDERED);
    await expect(fetchPageForUrl("https://intranet.example.com/x", { fallback })).rejects.toBeInstanceOf(
      ValidationError
    );
    await expect(fetchPageForUrl("http://example.com/x", { fallback })).rejects.toBeInstanceOf(ValidationError);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("keeps the plain result when the fallback throws or is also thin", async () => {
    mockFetch(THIN);
    const failing = vi.fn().mockRejectedValue(new Error("browser timed out"));
    expect((await fetchPageForUrl("https://example.com/app", { fallback: failing })).fetchedWith).toBe("fetch");
    const alsoThin = fallbackReturning(THIN);
    expect((await fetchPageForUrl("https://example.com/app", { fallback: alsoThin })).fetchedWith).toBe("fetch");
  });

  it("rethrows the refusal when the fallback fails on a 403", async () => {
    mockFetch("blocked", 403);
    const failing = vi.fn().mockRejectedValue(new Error("browser blocked too"));
    await expect(fetchPageForUrl("https://example.com/walled", { fallback: failing })).rejects.toMatchObject({
      networkCode: "HTTP_403",
    });
  });

  it("discards a fallback result from an address the guard rejects", async () => {
    mockFetch(THIN);
    const toHttp = await fetchPageForUrl("https://example.com/app", {
      fallback: fallbackReturning(RENDERED, "http://example.com/app"),
    });
    expect(toHttp.fetchedWith).toBe("fetch");

    dnsLookup.mockImplementation(async (host: string) =>
      host === "intranet.example.com" ? [{ address: "10.0.0.7", family: 4 }] : [{ address: "93.184.216.34", family: 4 }]
    );
    const toPrivate = await fetchPageForUrl("https://example.com/app", {
      fallback: fallbackReturning(RENDERED, "https://intranet.example.com/secrets"),
    });
    expect(toPrivate.fetchedWith).toBe("fetch");
    expect(toPrivate.text).not.toContain("Durable Objects");

    mockFetch("blocked", 403);
    await expect(
      fetchPageForUrl("https://example.com/walled", {
        fallback: fallbackReturning(RENDERED, "https://intranet.example.com/secrets"),
      })
    ).rejects.toMatchObject({ networkCode: "HTTP_403" });
  });

  it("keeps a fallback result that moved to another public URL, labelled with it", async () => {
    mockFetch(THIN);
    const moved = await fetchPageForUrl("https://example.com/app", {
      fallback: fallbackReturning(RENDERED, "https://www.example.com/app"),
    });
    expect(moved.url).toBe("https://www.example.com/app");
    expect(moved.fetchedWith).toBe("fallback");
  });

  it("discards fallback HTML larger than a fetched response may be", async () => {
    mockFetch(THIN);
    const huge = `<html><body><p>${"x".repeat(10_000_001)}</p></body></html>`;
    const page = await fetchPageForUrl("https://example.com/app", { fallback: fallbackReturning(huge) });
    expect(page.fetchedWith).toBe("fetch");
  });

  it("createACO passes the fallback through and records which path made the body", async () => {
    mockFetch(THIN);
    const aco = await createACO({
      url: "https://example.com/app",
      author: AUTHOR,
      fetchOptions: { fallback: fallbackReturning(RENDERED) },
    });
    expect(aco.body).toContain("Durable Objects");
    expect(aco.frontmatter.fetch_status).toEqual({ ok: true, fetchedWith: "fallback" });
  });

  it("createACO without a fallback is unchanged apart from recording the plain fetch", async () => {
    mockFetch(RENDERED);
    const aco = await createACO({ url: "https://example.com/ok", author: AUTHOR });
    expect(aco.frontmatter.fetch_status).toEqual({ ok: true, fetchedWith: "fetch" });
  });
});

describe("spaces at HTML tags (LAB-1903)", () => {
  const text = (html: string) => extractPageFromHtml(`<body>${html}</body>`, "https://example.com/t").text;

  it.each([
    ["www<wbr>.cm-porto<wbr>.pt", "www.cm-porto.pt"],
    ["<b>Porto</b>, known as", "Porto, known as"],
    ["It is <a href='/c'>a city</a>.", "It is a city."],
    ["(<I>since</I> <em><strong>1996</strong></em>)", "(since 1996)"],
    ["H<sub>2</sub>O and the 20<sup>th</sup>", "H2O and the 20th"],
    ["<span class='cap'>T</span>he lodge", "The lodge"],
    ["a<a id='x'></a>nchor", "anchor"],
  ])("an inline tag adds no space: %s", (html, expected) => {
    expect(text(html)).toBe(expected);
  });

  it.each([
    ["<p>One</p><p>Two</p>", "One Two"],
    ["<ul><li>One</li><li>Two</li></ul>", "One Two"],
    ["<table><tr><td>One</td><td>Two</td></tr></table>", "One Two"],
    ["One<br>Two<br/>Three<hr>Four", "One Two Three Four"],
    ["<div><b>One</b></div><div><i>Two</i></div>", "One Two"],
    ["<b>One</b><p>Two</p>", "One Two"],
    ["<my-badge>One</my-badge>Two<button>Three</button>", "One Two Three"],
    ["<article-x>One</article-x><abbr-y>Two</abbr-y>", "One Two"],
  ])("any other tag still separates words: %s", (html, expected) => {
    expect(text(html)).toBe(expected);
  });

  it("two elements side by side stay apart, as CSS usually shows them", () => {
    expect(text("<a>Rooms</a><a>Dining</a>")).toBe("Rooms Dining");
    expect(text("<span>Price</span><span>$40</span>")).toBe("Price $40");
  });

  it("never joins two numbers into one", () => {
    expect(text("$140<span>2 nights</span>")).toBe("$140 2 nights");
    expect(text("<b>$1,</b>140 and 5.<i>5</i>")).toBe("$1, 140 and 5. 5");
    expect(text("10<sup>6</sup> cells")).toBe("10 6 cells");
  });
});
