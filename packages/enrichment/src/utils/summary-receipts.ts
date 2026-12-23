import type { ACO } from "@atomic-content-protocol/core";
import { computeContentHash } from "@atomic-content-protocol/core";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function summaryReceiptsOf(frontmatter: Record<string, unknown>): unknown {
  const receipts = frontmatter["receipts"];
  return isRecord(receipts) ? receipts["summary"] : undefined;
}

/**
 * Whether the summary was written with receipts (`GroundedSummaryPipeline`) that
 * still hold: every entry's `text` is at its offsets in the summary, and every
 * receipt names the current body by its `content_hash`.
 *
 * `UnifiedPipeline` and `SummaryPipeline` leave such a summary alone, even with
 * `force`; rerun `GroundedSummaryPipeline` with `force` to regenerate it. Once
 * the summary was edited or the body changed, the receipts no longer hold, and
 * those pipelines may rewrite the summary (clearing the receipts).
 */
export function isGroundedSummary(aco: ACO): boolean {
  const summary = aco.frontmatter["summary"];
  const entries = summaryReceiptsOf(aco.frontmatter);
  if (typeof summary !== "string" || !summary.trim() || !Array.isArray(entries) || entries.length === 0) {
    return false;
  }
  const hash = computeContentHash(aco.body);
  return entries.every(
    (entry) =>
      isRecord(entry) &&
      typeof entry["start"] === "number" &&
      typeof entry["end"] === "number" &&
      summary.slice(entry["start"], entry["end"]) === entry["text"] &&
      Array.isArray(entry["receipts"]) &&
      entry["receipts"].length > 0 &&
      entry["receipts"].every((r) => isRecord(r) && r["content_hash"] === hash)
  );
}

/**
 * The frontmatter with `receipts.summary` removed: `receipts` goes too when
 * nothing else is left in it, and `receipts_version` when no receipts or facts
 * remain. Whoever writes a summary without receipts clears the old ones in the
 * same write (§3.17).
 */
export function withoutSummaryReceipts(frontmatter: Record<string, unknown>): Record<string, unknown> {
  if (summaryReceiptsOf(frontmatter) === undefined) return frontmatter;
  const { summary: _dropped, ...rest } = frontmatter["receipts"] as Record<string, unknown>;
  const { receipts: _old, receipts_version: version, ...others } = frontmatter;
  const keepReceipts = Object.keys(rest).length > 0;
  const keepVersion = version !== undefined && (keepReceipts || frontmatter["facts"] !== undefined);
  return {
    ...others,
    ...(keepReceipts ? { receipts: rest } : {}),
    ...(keepVersion ? { receipts_version: version } : {}),
  };
}
