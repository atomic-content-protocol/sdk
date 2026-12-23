/**
 * The version of @atomic-content-protocol/core. A test keeps it equal to
 * package.json, so a release that bumps the package bumps this too.
 */
export const CORE_VERSION = "0.5.0";

/**
 * Identifies the code that extracted a page's text. Stored on every receipt
 * (§3.17): a receipt made by one extractor may not match text extracted by another.
 */
export const EXTRACTOR_VERSION = `acp-core/${CORE_VERSION}`;
