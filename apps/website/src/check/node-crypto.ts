// Stands in for node:crypto in the browser bundle only (see astro.config.mjs): core hashes text with
// `createHash("sha256")`, and the browser's own SHA-256 is async.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

export function createHash(algorithm: string) {
  if (algorithm !== "sha256") throw new Error(`Unsupported hash: ${algorithm}`);
  const hash = sha256.create();
  const api = {
    update(text: string) {
      hash.update(utf8ToBytes(text));
      return api;
    },
    digest: (_encoding: "hex") => bytesToHex(hash.digest()),
  };
  return api;
}
