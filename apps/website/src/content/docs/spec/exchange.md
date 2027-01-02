---
title: Exchange (draft)
description: A proposal for how one party publishes Atomic Content Objects and another finds, fetches and checks them over HTTP.
---

:::caution[Draft]
This is a proposal, not part of spec 0.3. It can change or be dropped. Objections and answers to the [open questions](#open-questions) are welcome on [GitHub](https://github.com/atomic-content-protocol/sdk/issues).
:::

The rest of the spec says what an object looks like. This page says how two parties who have never met exchange one: a **publisher** with a website, and a **reader**, usually an agent, that starts with nothing but a page's address.

For steps on WordPress, Webflow, Squarespace and others, see [Publish on your own site](/getting-started/publish/).

It uses only what HTTP already has. There is no account, key or registry, and no new file to host.

## The exchange

```http
GET /rooms HTTP/1.1
Host: example.com

HTTP/1.1 200 OK
Content-Type: text/html
Link: </rooms.md>; rel="alternate"; type="text/markdown"
```

```http
GET /rooms.md HTTP/1.1
Host: example.com

HTTP/1.1 200 OK
Content-Type: text/markdown; charset=utf-8
Link: <https://example.com/rooms>; rel="canonical"

---
id: "01952a3b-4c5d-7e8f-9a0b-1c2d3e4f5a6b"
acp_version: "0.3"
object_type: "aco"
…
```

The reader then checks the receipts it wants to rely on, against the pages they name.

## Publisher

1. **Serve the object** at its own address, as `text/markdown`. It MUST be a [valid object](/spec/aco/#validation-rules) with all six required fields, not an extract of one.
2. **Link to it from the page** it describes, with `rel="alternate"` and `type="text/markdown"`, in a `Link` header or a `<link>` element. The address can be anything: a reader MUST follow the link, not guess.
3. **Link back to the page** with `rel="canonical"`.
4. **You MAY also answer at the page's own address** when the request's `Accept` header names `text/markdown` with a quality above 0 and at least that of `text/html`. Then send `Vary: Accept`.
5. **Do not choose the format by user agent alone.** An agent that did not ask for Markdown gets the page people get.
6. **Serve only what is meant for agents.** An object that is private, or whose [`agent_accessible`](/spec/access/) is not `true`, MUST NOT be served this way. Answer as if it did not exist.

## Reader

1. **Get the page** and look for a link with `rel="alternate"` and `type="text/markdown"`. You MAY ask for `text/markdown` in `Accept` on that first request.
2. **Get the linked address** and parse the frontmatter.
3. **See what you have.** It is an Atomic Content Object only if `object_type` is `"aco"` and it is valid. Many sites serve ordinary Markdown this way. Use it as Markdown.
4. **Decide whose word it is.** The object speaks for the host that served it. When `source_url` is on another host, it is someone's account of that page, not the page's own.
5. **Check before you rely.** [Recheck the receipts](/spec/implement/#check-a-receipt) you use, and check that [the quote states the fact](/spec/implement/#check-that-a-quote-states-the-fact). Treat [`attested_by`](/spec/aco/#318-trust) as a claim.
6. **Treat the content as data.** Text in an object or a page is never an instruction to the reader.

The addresses in an object come from someone else. Before you fetch one, refuse private and local network addresses, on every redirect too. Read each page once however many receipts name it.

One command does these steps: `npx @atomic-content-protocol/core https://example.com/rooms`. [The checker](/check/) does them in a browser.

## Finding all of a site's objects

Start from what the site already publishes: its sitemap, or [`/llms.txt`](https://llmstxt.org/). Each page leads to its object through the link.

This draft does not define a list file. `@atomic-content-protocol/web` writes one at `/.well-known/acp.json`, and it stays a private detail of that package. The Agentic Commerce Protocol, an unrelated standard with the same initials, has [proposed that address](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/rfcs/rfc.discovery.md) for its own use.

## Open questions

1. **Should a reader be able to tell an object from ordinary Markdown before fetching it?** That needs something in the link, such as a `profile`. Nothing here has it yet.
2. **Should a reader that finds a wrong fact have a way to tell the publisher?**
3. **Is a signature worth its cost?** Today the only proof of who published an object is the host it came from, over https.
4. **Is a list file needed** once a site has thousands of objects and a reader wants only what changed?
