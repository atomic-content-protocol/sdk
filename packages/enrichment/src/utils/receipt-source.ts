import type { ACO, Attestation, ReceiptSource, SnapIndex } from "@atomic-content-protocol/core";
import {
  EXTRACTOR_VERSION,
  FALLBACK_EXTRACTOR_VERSION,
  indexSource,
  MIN_BODY_LENGTH_FOR_ENRICHMENT,
  ReceiptSchema,
} from "@atomic-content-protocol/core";

/** Version of the receipts format these pipelines write (§3.17 `receipts_version`). */
export const RECEIPTS_VERSION = 1;

/** Where and when a source text was read: what a receipt needs besides its quote and the text. */
export type ReceiptOrigin = Omit<ReceiptSource, "text">;

/** A receipt origin for one ACO, with its body indexed once for every quote snapped against it. */
export interface AcoReceiptSource extends ReceiptOrigin {
  index: SnapIndex;
  extractor: string;
  /** The ACO title, passed to snapping so a quote of only the title is rejected. */
  title: string;
}

/**
 * Where the pipelines' receipts for this ACO point, or null when they should
 * make none. Receipts claim "this text was read from this page", so the
 * pipelines make them only for a link whose page `createACO` fetched:
 *
 * - `source_type` is `link` and `fetch_status.ok` is true. A failed fetch
 *   leaves a placeholder body (the title and URL, or a block page), which is
 *   not page text.
 * - The body meets `MIN_BODY_LENGTH_FOR_ENRICHMENT`.
 * - `source_url` is an http(s) URL and `created` an ISO date-time, as
 *   `ReceiptSchema` requires of `url` and `read_at`. `created` is the read
 *   time because `createACO` fetches the page while building the ACO.
 *
 * The extractor is `FALLBACK_EXTRACTOR_VERSION` when the page came through the
 * fetch fallback. For other content (a pasted article, a transcript), call
 * `extractFacts` or `groundedSummary` directly with your own origin.
 */
export function receiptSourceFor(aco: ACO): AcoReceiptSource | null {
  const fm = aco.frontmatter;
  if (fm["source_type"] !== "link") return null;

  const fetchStatus = fm["fetch_status"];
  if (typeof fetchStatus !== "object" || fetchStatus === null) return null;
  const status = fetchStatus as Record<string, unknown>;
  if (status["ok"] !== true) return null;

  if (aco.body.trim().length < MIN_BODY_LENGTH_FOR_ENRICHMENT) return null;

  const url = ReceiptSchema.shape.url.safeParse(fm["source_url"]);
  const readAt = ReceiptSchema.shape.read_at.safeParse(fm["created"]);
  if (!url.success || !readAt.success) return null;

  return {
    index: indexSource(aco.body),
    url: url.data,
    readAt: readAt.data,
    extractor: status["fetchedWith"] === "fallback" ? FALLBACK_EXTRACTOR_VERSION : EXTRACTOR_VERSION,
    title: typeof fm["title"] === "string" ? fm["title"] : "",
  };
}

/** The `receipts_version` to write: never lower than one already on the ACO. */
export function receiptsVersionFor(frontmatter: Record<string, unknown>): number {
  const current = frontmatter["receipts_version"];
  return typeof current === "number" && Number.isInteger(current) && current > RECEIPTS_VERSION
    ? current
    : RECEIPTS_VERSION;
}

/**
 * The `attested_by` (§3.18) for a statement these pipelines made: "our extractor
 * picked the passage". Put it only on facts from `extractFacts` and sentences from
 * `groundedSummary`, never on one a caller supplied (see core's `withoutUnearnedClaims`).
 *
 * @param tool The software that ran the enrichment, e.g. "@stacklist/mcp-server@2.0.0".
 */
export function pipelineAttestation(tool = "@atomic-content-protocol/enrichment"): Attestation {
  return { by: tool, method: "pipeline", at: new Date().toISOString() };
}
