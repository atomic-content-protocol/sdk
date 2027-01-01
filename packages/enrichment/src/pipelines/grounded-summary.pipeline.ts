import type { ACO } from "@atomic-content-protocol/core";
import { getEnrichmentStrategy } from "@atomic-content-protocol/core";
import type { IEnrichmentProvider } from "../providers/provider.interface.js";
import { groundedSummary } from "../utils/grounded-summary.js";
import { createProvenanceRecord } from "../utils/provenance.js";
import { pipelineAttestation, receiptSourceFor, receiptsVersionFor } from "../utils/receipt-source.js";
import type { EnrichmentOptions, EnrichmentResult, IEnrichmentPipeline } from "./pipeline.interface.js";
import { hasValue, readProvenance, resolveSourceType } from "./single-field.pipeline.js";

/**
 * GroundedSummaryPipeline — writes `summary` so that every sentence carries
 * receipts (`receipts.summary`, §3.17). See `groundedSummary` for how.
 *
 * Run it before `UnifiedPipeline` in a `BatchEnricher`: Unified then leaves the
 * summary alone (it never rewrites a summary whose receipts still hold, even
 * with `force`) and still fills tags, entities, classification and language.
 *
 * - Idempotent: an existing non-empty `summary` is left alone unless `force` is set.
 * - Only for a link whose page was fetched (`receiptSourceFor`); otherwise no model call.
 * - When no sentence can be backed (or an answer is malformed), the ACO is
 *   returned unchanged with no provenance, so a pipeline after it (Unified)
 *   writes an ordinary summary.
 * - Writes `receipts.summary` (replacing any earlier entries, keeping other
 *   `receipts` keys) and `receipts_version` with the summary,
 *   and `attested_by` on each entry with `attest`.
 *
 * Not in `PIPELINE_NAMES`: callers opt in explicitly.
 */
export class GroundedSummaryPipeline implements IEnrichmentPipeline {
  readonly name = "grounded-summary";
  readonly field = "summary";

  async enrich(aco: ACO, provider: IEnrichmentProvider, options?: EnrichmentOptions): Promise<EnrichmentResult> {
    const { frontmatter, body } = aco;
    const unchanged = (model: string): EnrichmentResult => ({ aco, fieldUpdated: this.field, confidence: 0, model });

    if (!options?.force && hasValue(frontmatter[this.field])) return unchanged("skipped");
    if (!getEnrichmentStrategy(resolveSourceType(frontmatter), body).summary) return unchanged("skipped");

    const source = receiptSourceFor(aco);
    if (!source) return unchanged("skipped");

    const result = await groundedSummary(source.index, source.title, provider, source);
    if (!result) return unchanged(provider.model);

    const receipts = frontmatter["receipts"];
    const otherReceipts = typeof receipts === "object" && receipts !== null && !Array.isArray(receipts) ? receipts : {};

    const attested_by = options?.attest ? pipelineAttestation(options.tool) : undefined;
    const sentences = attested_by ? result.sentences.map((s) => ({ ...s, attested_by })) : result.sentences;

    return {
      aco: {
        frontmatter: {
          ...frontmatter,
          summary: result.summary,
          receipts: { ...otherReceipts, summary: sentences },
          receipts_version: receiptsVersionFor(frontmatter),
          provenance: {
            ...readProvenance(frontmatter),
            summary: createProvenanceRecord(result.model, 0.9, { pipeline: this.name, tool: options?.tool }),
          },
        },
        body,
      },
      fieldUpdated: this.field,
      confidence: 0.9,
      model: result.model,
    };
  }
}
