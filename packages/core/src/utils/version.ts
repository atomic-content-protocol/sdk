/**
 * The version of @atomic-content-protocol/core. A test keeps it equal to
 * package.json; the default fetch User-Agent uses it.
 */
export const CORE_VERSION = "0.10.0";

/**
 * The spec version this package implements, and the `acp_version` that `createACO`
 * writes. It moves only when the spec does, not with every package release. 0.3 is
 * 0.2 plus receipts (§3.17) and trust fields (§3.18); every 0.2 object is still valid.
 */
export const SPEC_VERSION = "0.3";

/**
 * Identifies how a page's text was extracted. Stored on every receipt (§3.17):
 * offsets made against text from one extractor do not fit text from another.
 *
 * Bump the number only when extraction output changes for the same HTML
 * (text extraction, entity decoding, normalisation), not on every release:
 * consumers use it to decide whether stored receipts and caches are still
 * comparable with freshly extracted text.
 */
export const EXTRACTOR_VERSION = "acp-core-extract/3";

/**
 * Receipts made before version 3, whose text had a space at every HTML tag ("Porto , known as").
 * Version 3 leaves out the ones inside a line and changes nothing else.
 */
export const SPACED_EXTRACTOR = /^acp-core-extract\/[12](?:\+|$)/;

/**
 * The extractor stamp for text a caller's fetch fallback produced (a real
 * browser): the same extraction run on different HTML, so a plain refetch of the
 * page is not expected to reproduce it.
 */
export const FALLBACK_EXTRACTOR_VERSION = `${EXTRACTOR_VERSION}+fallback`;
