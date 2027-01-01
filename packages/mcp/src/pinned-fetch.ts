import { type LookupAddress, lookup as systemLookup } from "node:dns";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import type { LookupFunction } from "node:net";
import { pipeline, Readable } from "node:stream";
import { createBrotliDecompress, createGunzip } from "node:zlib";
import { isBlockedAddress } from "@atomic-content-protocol/core";

type Resolve = (host: string) => Promise<LookupAddress[]>;

const systemResolve: Resolve = (host) =>
  new Promise((resolve, reject) => {
    systemLookup(host, { all: true, verbatim: true }, (err, addresses) => (err ? reject(err) : resolve(addresses)));
  });

/** Resolves for the socket itself, and refuses the host when any answer is private. */
const checkedLookup =
  (resolve: Resolve): LookupFunction =>
  (host, options, callback) => {
    resolve(host).then(
      (addresses) => {
        const first = addresses[0];
        if (!first || addresses.some(({ address }) => isBlockedAddress(address))) {
          callback(new Error("the host resolves to a private address"), "", 0);
        } else if (options.all) callback(null, addresses);
        else callback(null, first.address, first.family);
      },
      (err) => callback(err, "", 0)
    );
  };

function decoded(res: IncomingMessage): Readable {
  const encoding = (res.headers["content-encoding"] ?? "identity").trim().toLowerCase();
  if (encoding === "identity" || encoding === "") return res;
  const inflate = encoding === "gzip" ? createGunzip() : encoding === "br" ? createBrotliDecompress() : undefined;
  if (!inflate) throw new Error(`unsupported content-encoding ${encoding}`);
  // pipeline, not pipe: a response that breaks off then ends the decompressor with an error.
  return pipeline(res, inflate, () => undefined);
}

function toResponse(res: IncomingMessage): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(res.headers)) {
    if (typeof value === "string") headers.set(name, value);
  }
  const status = res.statusCode ?? 0;
  const empty = status === 204 || status === 205 || status === 304;
  return new Response(empty ? null : (Readable.toWeb(decoded(res)) as ReadableStream), { status, headers });
}

/**
 * A `fetch` for core that closes the gap core's own leaves open. Core looks a host up, then Node's
 * fetch looks it up again to connect, and a hostile DNS server can answer public first and private
 * second. Here the socket connects only to an address this lookup checked.
 *
 * Only GET and `redirect: "manual"`, which is all core asks for. Core checks the URL before each
 * call: https only, no private literal address (the socket never looks those up).
 */
export function pinnedFetch(deadline: AbortSignal, resolve: Resolve = systemResolve): typeof globalThis.fetch {
  const lookup = checkedLookup(resolve);
  return async (input, init) => {
    const signal = init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline;
    signal.throwIfAborted();
    const headers = { ...Object.fromEntries(new Headers(init?.headers)), accept: "*/*", "accept-encoding": "gzip, br" };
    const res = await new Promise<IncomingMessage>((done, fail) => {
      // No shared agent: a pooled socket would skip the lookup.
      request(String(input), { lookup, agent: false, signal, headers }, done).on("error", fail).end();
    });
    try {
      return toResponse(res);
    } catch (err: unknown) {
      res.destroy();
      throw err;
    }
  };
}
