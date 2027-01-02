// The checker's page fetch. This endpoint is public, so it is stricter than core's: the socket can
// only connect to an address that was checked, which closes the DNS rebinding window core's fetch
// leaves open (a hostile DNS server answering public first and private second).
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import type { ClientRequest, IncomingMessage, RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip } from "node:zlib";
import { CORE_VERSION, type FetchedDocument, isBlockedAddress } from "@atomic-content-protocol/core";

export const MAX_PAGE_BYTES = 2_000_000;
export const PAGE_TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Why a page was not read, in words that are safe to show: no address, no upstream error text. */
const MESSAGES = {
  not_https: "Only https pages can be checked.",
  // One message for a private address and a failed lookup, so the answer says nothing about internal names.
  address: "The page's address could not be used. Check that it is correct.",
  redirects: "The page redirected too many times.",
  too_large: "The page is too large to check here.",
  timeout: "The page took too long to answer.",
  type: "The address did not return a web page.",
  network: "The page could not be reached.",
} as const;

export class PageError extends Error {
  readonly code: keyof typeof MESSAGES | "http_status";
  constructor(code: keyof typeof MESSAGES | "http_status", status?: number) {
    super(code === "http_status" ? `The page answered with HTTP status ${status}.` : MESSAGES[code]);
    this.code = code;
  }
}

export interface SafeFetchOptions {
  signal?: AbortSignal;
  /** Content types accepted, as prefixes. A missing header is accepted, as in core. */
  types?: readonly string[];
  /** For tests: the DNS answer and the transport. */
  resolve?: (host: string) => Promise<LookupAddress[]>;
  request?: (url: URL, options: RequestOptions, onResponse: (res: IncomingMessage) => void) => ClientRequest;
}

const PAGE_TYPES = ["text/html", "text/plain", "application/xhtml+xml"];

const systemResolve = (host: string) =>
  new Promise<LookupAddress[]>((resolve, reject) => {
    dnsLookup(host, { all: true, verbatim: true }, (err, addresses) => (err ? reject(err) : resolve(addresses)));
  });

/**
 * A `lookup` for the socket itself: it resolves once, refuses the host when any answer is private,
 * and hands the socket those same answers. There is no second lookup to rebind.
 */
function checkedLookup(resolve: NonNullable<SafeFetchOptions["resolve"]>): LookupFunction {
  return (host, options, callback) => {
    resolve(host).then(
      (addresses) => {
        const first = addresses[0];
        if (!first || addresses.some(({ address }) => isBlockedAddress(address))) {
          callback(new PageError("address"), "", 0);
        } else if (options.all) callback(null, addresses);
        else callback(null, first.address, first.family);
      },
      () => callback(new PageError("address"), "", 0)
    );
  };
}

/** The checks a URL must pass before anything connects. Names are checked when they resolve. */
function checkedUrl(raw: string, base?: string): URL {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    throw new PageError("address");
  }
  if (url.protocol !== "https:") throw new PageError("not_https");
  if (url.username || url.password || url.port) throw new PageError("address");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  // The socket skips `lookup` for a literal IP, so it is checked here.
  if (isIP(host) !== 0 && isBlockedAddress(host)) throw new PageError("address");
  return url;
}

function decoded(res: IncomingMessage): Readable {
  const encoding = (res.headers["content-encoding"] ?? "identity").trim().toLowerCase();
  if (encoding === "identity" || encoding === "") return res;
  const inflate = encoding === "gzip" ? createGunzip() : encoding === "br" ? createBrotliDecompress() : undefined;
  if (!inflate) throw new PageError("type");
  // pipeline, not pipe: an aborted response then ends the decompressor with an error.
  return pipeline(res, inflate, () => undefined);
}

/** The body as text, capped after decompression so a small compressed body cannot unpack past the cap. */
async function readCapped(res: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of decoded(res) as AsyncIterable<Buffer>) {
    received += chunk.byteLength;
    if (received > MAX_PAGE_BYTES) throw new PageError("too_large");
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

/** Read one https URL as text, following at most 3 redirects, each checked like the first. */
export async function safeFetch(raw: string, options: SafeFetchOptions = {}): Promise<FetchedDocument> {
  const request = options.request ?? httpsRequest;
  const lookup = checkedLookup(options.resolve ?? systemResolve);
  const types = options.types ?? PAGE_TYPES;
  // One deadline for the whole chain and the body, so a slow body or many hops cannot stretch it.
  const timeout = AbortSignal.timeout(PAGE_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;

  let url = checkedUrl(raw);
  try {
    for (let hop = 0; ; hop++) {
      signal.throwIfAborted();
      const res = await new Promise<IncomingMessage>((resolve, reject) => {
        // No shared agent: a pooled socket would skip the lookup above.
        const headers = {
          "user-agent": `ACP-SDK/${CORE_VERSION}`,
          accept: "*/*",
          "accept-language": "*",
          "accept-encoding": "gzip, br",
        };
        request(url, { lookup, agent: false, signal, headers }, resolve).on("error", reject).end();
      });
      try {
        const status = res.statusCode ?? 0;
        if (REDIRECTS.has(status) && res.headers.location) {
          if (hop >= MAX_REDIRECTS) throw new PageError("redirects");
          url = checkedUrl(res.headers.location, url.href);
          continue;
        }
        if (status < 200 || status > 299) throw new PageError("http_status", status);
        const type = (res.headers["content-type"] ?? "").toLowerCase();
        if (type && !types.some((t) => type.startsWith(t))) throw new PageError("type");
        if (Number(res.headers["content-length"]) > MAX_PAGE_BYTES) throw new PageError("too_large");
        const link = [res.headers["link"] ?? []].flat().join(", ") || null;
        return { text: await readCapped(res), url: url.href, contentType: type, link };
      } finally {
        res.on("error", () => undefined).destroy();
      }
    }
  } catch (err: unknown) {
    if (err instanceof PageError) throw err;
    throw new PageError(signal.aborted ? "timeout" : "network");
  }
}
