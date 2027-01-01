/**
 * @atomic-content-protocol/core — public package entry point.
 *
 * Re-exports the full public API of the ACP Core SDK:
 *
 *   - schema    — Zod validators for ACO, Container, Collection, edges, provenance
 *   - types     — Runtime TypeScript interfaces (ACO, Container, Collection, etc.)
 *   - io        — parseACO, parseAndValidateACO, serializeACO
 *   - storage   — IStorageAdapter, FilesystemAdapter
 *   - graph     — getRelatedACOs
 *   - utils     — generateId, computeContentHash, computeTokenCounts, error classes,
 *                 getEnrichmentStrategy, SOURCE_TYPE_MODALITY, MODALITY_ENRICHMENT
 *   - migrate   — migrate function + MigrationError
 *
 * Plus two convenience functions:
 *   - createACO       — build a fully-initialised ACO with defaults applied
 *   - validateACO     — validate frontmatter against ACOFrontmatterSchema
 */

// ---------------------------------------------------------------------------
// Sub-module re-exports
// ---------------------------------------------------------------------------

// Graph traversal
export * from "./graph/index.js";
// File I/O
export * from "./io/index.js";
// Migration
export { migrate } from "./migrate.js";
// Schema (Zod validators + inferred TypeScript types)
export * from "./schema/index.js";
// Storage
export * from "./storage/index.js";
// Runtime interfaces
export * from "./types/index.js";
// Utilities (ids, hashing, token counting, errors, URL fetching, source-type strategy)
export * from "./utils/index.js";

// ---------------------------------------------------------------------------
// Convenience imports (used by createACO / validateACO below)
// ---------------------------------------------------------------------------

import { acoWarnings, contentHashIssue, type ValidationIssue } from "./checks.js";
import type { SourceType } from "./schema/aco.schema.js";
import { ACOFrontmatterSchema } from "./schema/aco.schema.js";
import type { ACO } from "./types/aco.js";
import { FetchError, type FetchStatus, ValidationError } from "./utils/errors.js";
import { type FetchBodyOptions, fetchPageForUrl, isExtractionTooThin } from "./utils/fetch-url.js";
import { computeContentHash } from "./utils/hash.js";
import { generateId } from "./utils/id.js";
import { MIN_BODY_LENGTH_FOR_ENRICHMENT, SOURCE_TYPE_MODALITY } from "./utils/source-type.js";
import { computeTokenCounts } from "./utils/token-count.js";
import { SPEC_VERSION } from "./utils/version.js";

// ---------------------------------------------------------------------------
// createACO
// ---------------------------------------------------------------------------

/**
 * Parameters accepted by `createACO`.
 *
 * All fields are optional except `author`, which is required by the spec (§3.4).
 * Any extra frontmatter fields can be passed via `frontmatter` and will be
 * merged in, with generated fields taking precedence over anything in
 * `frontmatter` that overlaps.
 */
export interface CreateACOParams {
  /** Human-readable title. */
  title?: string;
  /**
   * Markdown body content. Mutually exclusive with `url`.
   * If neither `body` nor `url` is provided, body defaults to an empty string.
   */
  body?: string;
  /**
   * URL to fetch body content from. Mutually exclusive with `body`.
   * The SDK handles SSRF guard, fetch, HTML extraction, and SPA fallback.
   * If the fetch fails, the ACO is still returned with a synthesised body and
   * `fetch_status: { ok: false, ... }` in the frontmatter so the caller knows.
   * When provided and `source_type` is omitted, defaults to `"link"`.
   */
  url?: string;
  /**
   * Options for fetching `url`: `maxChars`, `userAgent`, and a `fallback` that
   * fetches the page another way (a real browser) when the plain fetch is refused
   * or extracts too thin. See `FetchBodyOptions`.
   */
  fetchOptions?: FetchBodyOptions;
  /**
   * How the ACO was created.
   * Defaults to `"manual"` (or `"link"` when `url` is provided).
   */
  source_type?: SourceType;
  /**
   * Author identity. Required by spec §3.4.
   * `id` is the implementation-specific user/system identifier.
   * `name` is the human-readable display name.
   */
  author: { id: string; name: string };
  /**
   * Additional frontmatter fields to merge in.
   * Generated fields (`id`, `created`, `acp_version`, `object_type`,
   * `content_hash`, `token_counts`) always take precedence.
   */
  frontmatter?: Record<string, unknown>;
}

/**
 * createACO — construct a fully-initialised ACO with generated fields.
 *
 * Generated fields (always set, not overridable via `params.frontmatter`):
 *   - `id`            — UUID v7
 *   - `acp_version`   — `SPEC_VERSION`
 *   - `object_type`   — "aco"
 *   - `created`       — current UTC timestamp (ISO 8601)
 *   - `content_hash`  — SHA-256 of the normalised body
 *   - `token_counts`  — token count estimates (approximate always; cl100k if tiktoken installed)
 *
 * The returned object is a valid `ACO` but is NOT automatically persisted.
 * Pass it to `adapter.putACO()` to write it to storage.
 */
export async function createACO(params: CreateACOParams): Promise<ACO> {
  // Programmer error — mutually exclusive fields
  if (params.url !== undefined && params.body !== undefined) {
    throw new ValidationError("`url` and `body` are mutually exclusive in CreateACOParams");
  }

  // Capture before the async fetch so we can reference it in generatedFields
  // without re-reading params.url after the body may have been replaced.
  const hasUrl = params.url !== undefined;

  let body = params.body ?? "";
  let fetchStatus: FetchStatus | undefined;

  if (hasUrl) {
    try {
      // fetchPageForUrl rather than fetchBodyForUrl so the page's own <title>
      // is available to the thin-body check. `params.title` is undefined for
      // the common createACO({ url }) call, which left that check dead.
      const page = await fetchPageForUrl(params.url as string, params.fetchOptions);
      body = page.text;
      // A 200 response is not the same as a usable page. Script-only pages,
      // bot walls and consent interstitials all return content that extracts
      // to little more than the title. Enriching that produces a fluent,
      // confident ACO about whatever fragment survived, which is worse than
      // no ACO — so report it as a permanent fetch failure and let the caller
      // decide. Callers already branching on `fetch_status` need no change.
      fetchStatus = isExtractionTooThin(body, params.title ?? page.title)
        ? {
            ok: false,
            permanent: true,
            networkCode: "EXTRACTION_TOO_THIN",
            message: `Fetched ${params.url as string} but extracted only ${body.trim().length} characters of text`,
            ...(page.fetchedWith ? { fetchedWith: page.fetchedWith } : {}),
          }
        : { ok: true, ...(page.fetchedWith ? { fetchedWith: page.fetchedWith } : {}) };
    } catch (err: unknown) {
      if (err instanceof FetchError) {
        // Degrade gracefully: synthesise body from available metadata so
        // downstream enrichment still has signal to work with.
        body = [params.title, params.url].filter(Boolean).join(" — ");
        fetchStatus = {
          ok: false,
          networkCode: err.networkCode,
          permanent: err.permanent,
          message: err.message,
        };
      } else {
        // ValidationError (SSRF) and unexpected errors propagate as-is
        throw err;
      }
    }
  }

  const now = new Date().toISOString();
  const resolvedSourceType = params.source_type ?? (hasUrl ? "link" : "manual");
  const modality = SOURCE_TYPE_MODALITY[resolvedSourceType] ?? "text";

  // content_hash is omitted for ALL media modalities (image + video) regardless
  // of whether a transcript body exists. The hash should reflect the binary file,
  // not the transcript — two videos with identical transcripts but different files
  // would otherwise deduplicate incorrectly. Callers must set content_hash via
  // params.frontmatter using the file's actual binary hash.
  const omitContentHash = modality === "image" || modality === "video";

  // token_counts are useful for transcript bodies but noise for empty/filename-only
  // bodies. Use MIN_BODY_LENGTH_FOR_ENRICHMENT as the consistent threshold.
  const omitTokenCounts =
    modality === "image" || (modality === "video" && body.trim().length < MIN_BODY_LENGTH_FOR_ENRICHMENT);

  const generatedFields: Record<string, unknown> = {
    id: generateId(),
    acp_version: SPEC_VERSION,
    object_type: "aco",
    source_type: resolvedSourceType,
    created: now,
    author: params.author,
    // computeContentHash normalises the body itself (line endings, trim, NFC).
    ...(!omitContentHash ? { content_hash: computeContentHash(body) } : {}),
    ...(!omitTokenCounts ? { token_counts: await computeTokenCounts(body) } : {}),
    // fetch_status is SDK-generated — always wins over caller-supplied frontmatter.
    // Omitted entirely for body-only ACOs (no url provided).
    ...(fetchStatus !== undefined ? { fetch_status: fetchStatus } : {}),
  };

  if (params.title !== undefined) {
    generatedFields["title"] = params.title;
  }

  const callerFrontmatter: Record<string, unknown> = {
    ...(params.frontmatter ?? {}),
  };

  // Set source_url when url was provided and caller hasn't already set it.
  // Intentionally in callerFrontmatter (lower precedence) so callers can
  // override it via params.frontmatter if needed.
  if (hasUrl && callerFrontmatter["source_url"] === undefined) {
    callerFrontmatter["source_url"] = params.url;
  }

  const frontmatter: Record<string, unknown> = {
    // Caller-supplied extra fields go in first (lowest precedence)
    ...callerFrontmatter,
    // Generated / required fields always win
    ...generatedFields,
  };

  return { frontmatter, body };
}

// ---------------------------------------------------------------------------
// validateACO
// ---------------------------------------------------------------------------

export type { ValidationIssue } from "./checks.js";

/**
 * validateACO — validate an ACO frontmatter record against the ACOFrontmatterSchema.
 *
 * This is a non-throwing alternative to parsing with schema validation.
 * Use it when you want to report errors to the user rather than crash.
 *
 * Pass the body as well to verify `content_hash` against it: a body edited
 * after hashing is then invalid (§3.5). Without a body the hash is not checked.
 *
 * `warnings` lists spec guidance the object does not follow (missing companion
 * fields for its source type, timestamps that are not ISO 8601 with a timezone,
 * more than 20 tags, a summary over 500 characters). Warnings never make an
 * object invalid.
 *
 * @param frontmatter  The raw frontmatter record to validate.
 * @param body         The Markdown body, when `content_hash` should be checked.
 * @returns            `{ valid: true, errors: null, warnings }` on success,
 *                     `{ valid: false, errors: [...], warnings }` on failure.
 */
export function validateACO(
  frontmatter: Record<string, unknown>,
  body?: string
): {
  valid: boolean;
  errors: ValidationIssue[] | null;
  warnings: ValidationIssue[];
} {
  const result = ACOFrontmatterSchema.safeParse(frontmatter);
  const warnings = acoWarnings(frontmatter);

  const errors: ValidationIssue[] = result.success
    ? []
    : result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      }));
  const hashIssue = body === undefined ? null : contentHashIssue(frontmatter, body);
  if (hashIssue) errors.push(hashIssue);

  return errors.length === 0 ? { valid: true, errors: null, warnings } : { valid: false, errors, warnings };
}
