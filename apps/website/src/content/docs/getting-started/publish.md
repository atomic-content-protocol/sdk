---
title: Publish on your own site
description: "Put an Atomic Content Object next to a page on your own website: the file, the link, and the steps for WordPress, Webflow, Squarespace, plain HTML and your own server."
---

You need two things: a file that lists the page's facts with their quotes, and one line on the page that links to the file. No account is needed, and the page itself looks the same as before.

The rules behind these steps are in the [exchange draft](/spec/exchange/). It is a proposal, so they can still change.

## 1. Make the file

The file is Markdown with a block of fields at the top, one file for each page. [Quick Start](/getting-started/quickstart/) shows the six fields it must have, and [Facts with receipts](/getting-started/facts-with-receipts/) shows how a fact carries its quote.

You can write the fields by hand, but not the receipts: each one holds the quote's exact position and a hash of the page text. This script makes them from your live page. It needs [Node.js](https://nodejs.org/) 22 or later. Run `npm install @atomic-content-protocol/core` in an empty folder, save the script there as `make.mjs`, change the values, and run `node make.mjs`.

```js
import { writeFile } from "node:fs/promises";
import { createACO, fetchPageForUrl, receiptFor, serializeACO, validateACO } from "@atomic-content-protocol/core";

const url = "https://example.com/rooms";
const page = await fetchPageForUrl(url);

const fact = (type, value, quote) => {
  const receipt = receiptFor(quote, { text: page.text, url, readAt: new Date().toISOString() });
  if (!receipt) throw new Error(`Not on the page: ${quote}`);
  return { type, value, receipt };
};

const aco = await createACO({
  title: "Rooms",
  body: "The rooms at our inn.",
  source_type: "link",
  author: { id: "https://example.com", name: "Example Inn" },
  frontmatter: {
    source_url: url,
    agent_accessible: true,
    receipts_version: 1,
    // The quote is copied from the page, and contains every word of the value.
    facts: [fact("number", "27 guest rooms", "The inn has 27 guest rooms on two floors")],
  },
});

const { errors } = validateACO(aco.frontmatter, aco.body);
if (errors) throw new Error(JSON.stringify(errors));
await writeFile("rooms.md", serializeACO(aco.frontmatter, aco.body));
```

Everything in the file is public once it is online. Make the file again when the facts on the page change.

## 2. Put the file online and link to it

Upload the file, open its address in a browser to see that it is there, then put this line in the `<head>` of the page it describes, with your file's address:

```html
<link rel="alternate" type="text/markdown" href="https://example.com/rooms.md">
```

The address can be anything, and can be on another host. Two things to know before you choose:

- **The host that serves the file is the one that speaks.** A file on `example.com` is Example's own word. The same file on a platform's file server is shown as published by that server.
- **The draft asks for the type `text/markdown`.** Some platforms only take a `.txt` file, which is normally sent as `text/plain`. Our checker and the `acp-check` command read that too, when the link says `text/markdown` as above. Another reader may not. WordPress.com, Webflow and Squarespace do not document which type they send, so [check the result](#3-check-the-result).

| Platform | Can it host a `.md` file? | Can one page have the link? |
|---|---|---|
| [Plain HTML](#plain-html) | Yes | Yes |
| [WordPress, self-hosted](#wordpress-self-hosted) | Not in the Media Library. Use `.txt`, or upload `.md` to the server | Yes, with a few lines of PHP |
| [WordPress.com](#wordpresscom) | By SFTP, on a paid plan | Yes, on a paid plan |
| [Webflow](#webflow) | Only in the well-known folder, on a Premium site plan or higher. Otherwise use `.txt` | Yes, on a paid plan |
| [Squarespace](#squarespace) | Not on your own domain | Yes, on the Core plan or higher |
| [Your own server](#your-own-server) | Yes | Yes |

### Plain HTML

1. Put `rooms.md` next to `rooms.html`.
2. Add the link line to the `<head>` of `rooms.html`.

If opening the file downloads it, that is fine for an agent. If the checker says that the address did not return a web page, the server sends the wrong type: see [your own server](#your-own-server).

**GitHub Pages** builds a site with Jekyll by default, and Jekyll turns a Markdown file that starts with a block of fields into a web page. Add an empty file named `.nojekyll` to the root of the folder you publish, which [turns Jekyll off](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site). Do this only if your site does not use Jekyll.

### WordPress, self-hosted

The Media Library refuses `.md`: it is not in WordPress's [list of file types](https://developer.wordpress.org/reference/functions/wp_get_mime_types/). `.txt` is.

1. Rename the file to `rooms.txt`, upload it under **Media**, and copy its address. Or upload `rooms.md` to your site's main folder with your host's file manager or SFTP.
2. Add the link to that one page through the [`wp_head`](https://developer.wordpress.org/reference/hooks/wp_head/) hook, in the `functions.php` of your [child theme](https://developer.wordpress.org/themes/advanced-topics/child-themes/). `rooms` is the page's slug, see [`is_page`](https://developer.wordpress.org/reference/functions/is_page/):

```php
add_action( 'wp_head', function () {
  if ( is_page( 'rooms' ) ) {
    echo '<link rel="alternate" type="text/markdown" href="https://example.com/rooms.md">' . "\n";
  }
} );
```

Do not paste the link into a box that adds code to every page. The file describes one page.

### WordPress.com

This needs a paid plan with hosting features turned on. The free plan can do neither step.

1. Upload `rooms.md` [with SFTP](https://wordpress.com/support/sftp/) to `/wp-content/uploads/`. WordPress.com [limits which folders you can change](https://wordpress.com/support/sftp/troubleshooting-sftp/), and `/wp-content/` is one you can. On the same plans the Media Library [takes `.txt`](https://wordpress.com/support/accepted-filetypes/), not `.md`.
2. Add the PHP above to the `functions.php` of a [child theme](https://wordpress.com/support/themes/child-themes/), or through a [plugin like Code Snippets](https://wordpress.com/support/code/). The [header code guide](https://wordpress.com/support/adding-code-to-headers/) from WordPress.com adds its code to every page, so it does not fit here.

### Webflow

**Premium site plan or higher, on your own domain.** Webflow [serves `.md` files from a well-known folder](https://help.webflow.com/hc/en-us/articles/36293473743123-Upload-a-well-known-file), up to 30 files of 100 KB each:

1. In the **Assets** panel, create a folder named `well-known` and upload `rooms.md` to it.
2. Publish the site. The file is at `https://example.com/.well-known/rooms.md`.

**Other paid plans.** The Assets panel [takes `.txt`, not `.md`](https://help.webflow.com/hc/en-us/articles/33961269934227-Assets-panel). Upload `rooms.txt`, then use **Copy Link** in its menu. The file is on Webflow's file server, so a reader sees that server as the speaker. Replacing the file changes its address, so update the link too.

Then add the link line in **Page settings**, **Custom code**, **Inside `<head>` tag**, and publish. This [needs a paid site plan or Workspace](https://help.webflow.com/hc/en-us/articles/33961357265299-Custom-code-in-head-and-body-tags).

### Squarespace

Squarespace cannot serve the file from your own domain: an uploaded file is [stored on its file servers](https://support.squarespace.com/hc/en-us/articles/205812748-Image-and-file-URLs-in-Squarespace), and that address cannot be changed. A reader sees Squarespace's server as the speaker. To be the speaker yourself, host the file somewhere you control, such as a subdomain on another host, and do only step 3.

1. Open any link editor, choose **File** and [upload the file](https://support.squarespace.com/hc/en-us/articles/205813928-Upload-rename-and-delete-files-on-your-site). Squarespace says it takes most file types. Use `rooms.txt`: a server is more likely to send that as plain text.
2. Open the file from that link and copy the address from the browser.
3. In the **Pages** panel, open the page's settings, then **Advanced**, and add the link line to **Page Header Code Injection**. [Code injection](https://support.squarespace.com/hc/en-us/articles/205815908-Customize-parts-of-your-site-with-code-injection) needs the Core, Plus or Advanced plan, or some older plans. Squarespace warns that HTML added there can disappear if you turn off the header's transparency, so check the page again after design changes.

### Your own server

Send the file as `text/markdown`, and link it to its page and back. The `Link` header does the same as the line in the page, so you need only one of the two.

**Apache**, in the site's `.htaccess`, with [mod_mime](https://httpd.apache.org/docs/current/mod/mod_mime.html#addtype) and [mod_headers](https://httpd.apache.org/docs/current/mod/mod_headers.html#header):

```apache
AddType text/markdown .md

<Files "rooms.html">
  Header add Link "</rooms.md>; rel=\"alternate\"; type=\"text/markdown\""
</Files>
<Files "rooms.md">
  Header set Link "<https://example.com/rooms.html>; rel=\"canonical\""
</Files>
```

**nginx**, in the `server` block, with [`default_type`](https://nginx.org/en/docs/http/ngx_http_core_module.html#default_type) and [`add_header`](https://nginx.org/en/docs/http/ngx_http_headers_module.html#add_header):

```nginx
location = /rooms {
  try_files /rooms.html =404;
  add_header Link '</rooms.md>; rel="alternate"; type="text/markdown"';
}
location = /rooms.md {
  types { }
  default_type "text/markdown; charset=utf-8";
  add_header Link '<https://example.com/rooms>; rel="canonical"';
}
```

**A site you build with code:** [`@atomic-content-protocol/web`](https://github.com/atomic-content-protocol/sdk/tree/main/packages/web) makes an object for every page at build time and sends these headers for you.

## 3. Check the result

Paste the page's address, not the file's, into [the checker](/check/). You should see your domain as the publisher and each fact as "Found on the source page". Or run:

```bash
npx @atomic-content-protocol/core https://example.com/rooms
```

If something is wrong:

| The checker says | What to do |
|---|---|
| No facts file on this page | The link is missing from the page's HTML, or a cache still serves the old page. Look for `text/markdown` in the page's source. |
| The facts file could not be read | Open the file's address in a private window. It must be public, on https, and sent as `text/markdown` or `text/plain`. |
| The facts file has mistakes | The fields it names are missing or wrong. `content_hash` means the text was edited after the file was made: make it again. |
| Not found on the source page | The page no longer has that exact sentence. Make the file again. |
| The object does not link back to this page | A note, not an error. It needs a `Link` header on the file, which WordPress uploads, Webflow and Squarespace do not let you set. |
