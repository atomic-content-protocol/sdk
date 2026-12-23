import type { ACO } from "@atomic-content-protocol/core";
import {
  EXTRACTOR_VERSION,
  FALLBACK_EXTRACTOR_VERSION,
  getEnrichmentStrategy,
  indexSource,
  type SnapIndex,
} from "@atomic-content-protocol/core";
import { z } from "zod";
import { hasValue, resolveSourceType } from "../pipelines/single-field.pipeline.js";

/** Version of the receipts format these pipelines write (§3.17 `receipts_version`). */
export const RECEIPTS_VERSION = 1;

/** What a receipt needs besides its quote: the indexed source text and where and when it was read. */
export interface AcoReceiptSource {
  /** The ACO body, normalised and indexed once for every quote snapped against it. */
  index: SnapIndex;
  url: string;
  readAt: string;
  extractor: string;
  /** The ACO title, passed to snapping so a quote of only the title is rejected. */
  title: string;
}

// Same checks as ReceiptSchema (core), so a source that passes here yields receipts that pass there.
const HttpUrl = z
  .string()
  .regex(/^https?:\/\/\S+$/i)
  .pipe(z.url({ protocol: /^https?$/ }));
const IsoDateTime = z.iso.datetime({ offset: true });

/**
 * Where receipts for this ACO point, or null when none can be made: the body
 * is too thin to enrich, there is no http(s) `source_url`, or `created` is not
 * an ISO date-time.
 *
 * - The source text is the ACO body (for a link, the page text `createACO`
 *   fetched, already decoded once).
 * - The read time is `created`: `createACO` fetches the page while building
 *   the ACO, so that is when the text was read.
 * - The extractor is `FALLBACK_EXTRACTOR_VERSION` when `fetch_status` says the
 *   page came through the fetch fallback, and `EXTRACTOR_VERSION` otherwise.
 */
export function receiptSourceFor(aco: ACO): AcoReceiptSource | null {
  const fm = aco.frontmatter;
  if (!getEnrichmentStrategy(resolveSourceType(fm), aco.body).textEnrichment) return null;

  const url = HttpUrl.safeParse(fm["source_url"]);
  const readAt = IsoDateTime.safeParse(fm["created"]);
  if (!url.success || !readAt.success) return null;

  const fetchStatus = fm["fetch_status"];
  const viaFallback =
    typeof fetchStatus === "object" &&
    fetchStatus !== null &&
    (fetchStatus as Record<string, unknown>)["fetchedWith"] === "fallback";

  return {
    index: indexSource(aco.body),
    url: url.data,
    readAt: readAt.data,
    extractor: viaFallback ? FALLBACK_EXTRACTOR_VERSION : EXTRACTOR_VERSION,
    title: typeof fm["title"] === "string" ? fm["title"] : "",
  };
}

function summaryReceiptsOf(frontmatter: Record<string, unknown>): unknown {
  const receipts = frontmatter["receipts"];
  return typeof receipts === "object" && receipts !== null
    ? (receipts as Record<string, unknown>)["summary"]
    : undefined;
}

/**
 * Whether the summary was written with receipts (`GroundedSummaryPipeline`).
 * Other pipelines leave such a summary alone, even with `force`: rewriting it
 * would leave receipts for sentences that are gone. Rerun
 * `GroundedSummaryPipeline` with `force` to regenerate it.
 */
export function isGroundedSummary(frontmatter: Record<string, unknown>): boolean {
  const entries = summaryReceiptsOf(frontmatter);
  return hasValue(frontmatter["summary"]) && Array.isArray(entries) && entries.length > 0;
}

/**
 * The frontmatter with `receipts.summary` removed (and `receipts` too when
 * nothing else is left in it). Whoever writes a summary without receipts
 * clears the old ones in the same write (§3.17).
 */
export function withoutSummaryReceipts(frontmatter: Record<string, unknown>): Record<string, unknown> {
  if (summaryReceiptsOf(frontmatter) === undefined) return frontmatter;
  const { summary: _dropped, ...rest } = frontmatter["receipts"] as Record<string, unknown>;
  const { receipts: _old, ...others } = frontmatter;
  return Object.keys(rest).length > 0 ? { ...others, receipts: rest } : others;
}
