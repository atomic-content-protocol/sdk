# @atomic-content-protocol/web

Make any website readable by AI agents through ACP, and measure who reads it.

- **Build:** every page becomes `<path>.md`, an Atomic Content Object made the same way Stacklist makes card ACOs (`createACO`, `status: final`, `agent_accessible: true`, `source_url`, facts and a summary with receipts). Pages keep their `id` across rebuilds; unchanged pages are not re-enriched. `/.well-known/acp.json` lists every page with its token cost as HTML and as ACO.
- **Serve:** a dependency-free edge handler (Cloudflare Workers, Deno, Bun, Node) that gives agents the ACO without them knowing ACP exists, and never changes what search engines and people see.
- **Measure:** each agent visit becomes a PostHog `bot_fetch` event (the event and `bot_class` values Stacklist already uses), with what was served and what it cost.

## 1. Build the ACOs

```bash
# From a static export
npx @atomic-content-protocol/web build --from out --origin https://example.com --out out

# From a running site (server-rendered frameworks): reads its sitemap
npx @atomic-content-protocol/web build --from http://localhost:3000 --origin https://example.com --out public
```

Use the full package name with `npx`. The short name `acp-web` works only where this package is installed; anywhere else, `npx acp-web` runs another project's package.

Set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` to enrich: facts and a summary with receipts, tags, key entities, classification and language. `--no-enrich` skips it and makes no model call.

Real output without facts, a one-page Next.js site measured on 2026-10-09:

```
new       /  24358 → 2042 tokens

1 pages as ACOs. An agent reading every page pays 2,042 tokens instead of 24,358 (91.6% less).
```

That compares one page with its raw HTML, which is mostly markup. It is not a typical saving: against plain Markdown or plain text the difference is much smaller, and plain text can be cheaper than an ACO. See the [benchmark](https://github.com/atomic-content-protocol/sdk/tree/main/examples/agent-tokens).

Or from code: `buildSiteACOs({ pages, origin, outDir, author, enrich })` with `pagesFromDirectory(dir)` or `pagesFromSitemap(url)` from `@atomic-content-protocol/web/build`.

### Facts and receipts

Each fact, and each sentence of the summary, carries a [receipt](https://atomiccontentprotocol.org/spec/aco/): the passage of the page it came from, word for word. Code finds that passage in the page's text. A quote that is not on the page is dropped, and so is a fact whose quote does not contain its value. When no summary sentence can be backed by a quote, the page gets an ordinary summary without receipts.

Once the files are live and [served](#2-serve-them), anyone can check a page, with no model call:

```bash
npx @atomic-content-protocol/core https://example.com/about
```

- The text is read from the HTML the same way the checker reads the live page. If your host changes the text after the build (hides email addresses, adds a banner inside the article), a quote it touched reads as gone.
- Receipts name `--origin`, never the local address the build read from. Each page must answer at its clean address there (`/about`, not only `/about.html`).
- After you edit a page, its old quotes read as gone until you build again.

### Model calls

| Page | Model calls |
|---|---|
| New or changed | up to 4: one for facts, two for the summary, one for tags and the rest |
| New or changed, no passage found for the summary | 3 |
| Unchanged | 0 |
| Unchanged, never read for facts, with `--backfill` | up to 4, once |
| Any page with `--no-enrich` | 0 |

Before facts, a page took one call. If a provider fails and you set both keys, the same call is tried again with the other provider.

"Unchanged" is decided from the files of the last build in `--out`. A host that builds from a fresh checkout has none, so every page is new on every deploy: build where the files are kept, or commit them.

**Pages built before facts existed stay as they are.** They are unchanged, so upgrading this package never spends money on them by itself; the build prints how many there are. To add facts, run once with `--backfill` (`backfill: true` in code). It keeps the page's `id`, `created`, tags and any summary a person wrote, and replaces a summary a model wrote without receipts. Each page it finishes is recorded in the manifest as `receipts`, with 0 when nothing could be backed, and is not asked about again until the page changes. It also finishes pages where a model call failed, and pages first built with `--no-enrich`.

## 2. Serve them

```ts
import { handleWithACP, posthogSink } from "@atomic-content-protocol/web";

export default {
  fetch: (request, env, ctx) =>
    handleWithACP(request, {
      fetchPage: (req) => env.ASSETS.fetch(req), // or your framework's handler, or fetch(origin)
      onHit: posthogSink({ apiKey: env.POSTHOG_KEY, properties: { site: "example.com" } }),
      waitUntil: (p) => ctx.waitUntil(p),
    }),
};
```

Who gets what:

| Request | Response |
|---|---|
| `GET /about.md` | the ACO |
| `Accept: text/markdown` preferred over HTML | the ACO |
| AI assistants and AI crawlers, only with `serveTo: "ai"` (default `"none"`) | the ACO; otherwise the page |
| Search crawlers (Googlebot, Bingbot…) and people | the page, always |

Every HTML page gets `Link: </about.md>; rel="alternate"; type="text/markdown"`. ACO responses carry `rel="canonical"` back to the page (with its trailing slash, when its `source_url` has one) and `Vary: Accept, User-Agent`. Agents are classified by Cloudflare's `verifiedBotCategory` first, then by user agent.

## 3. Measure

Events are `bot_fetch` with Stacklist's properties (`bot_class`, `verified_bot_category`, `path`, `user_agent`, `status`, `bytes_served`…) plus `served_format` (`html` | `aco`), `acp_reason` (`md_url` | `accept` | `agent`), `aco_available`, `agent_name` and `tokens_served_approx`. Exact per-page token costs are in `/.well-known/acp.json`.

Note: frontmatter costs roughly 250 tokens per page, and receipts add to it: about 1,000 tokens for 6 facts and a summary, about 1,800 for 12 facts (the most a page gets), measured with one-sentence quotes. So on a page that is almost pure text the ACO can cost more than the HTML. Real builder and framework pages are mostly markup and scripts, which is where the savings come from; the manifest shows both numbers for every page.
