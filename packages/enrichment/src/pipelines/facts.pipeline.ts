import type { ACO } from "@atomic-content-protocol/core";
import type { IEnrichmentProvider } from "../providers/provider.interface.js";
import { extractFacts } from "../utils/facts.js";
import { createProvenanceRecord } from "../utils/provenance.js";
import { RECEIPTS_VERSION, receiptSourceFor } from "../utils/receipt-source.js";
import type { EnrichmentOptions, EnrichmentResult, IEnrichmentPipeline } from "./pipeline.interface.js";
import { hasValue, readProvenance } from "./single-field.pipeline.js";

/**
 * FactsPipeline — fills `facts` (§3.17) with facts the body states, each with a
 * receipt that quotes the body. See `extractFacts` for what is kept.
 *
 * - Idempotent: an existing non-empty `facts` is left alone unless `force` is set.
 * - No model call when no receipt could be made: a thin body, no http(s)
 *   `source_url`, or a `created` that is not an ISO date-time (`receiptSourceFor`).
 * - When no fact survives, the ACO is returned unchanged with no provenance, so
 *   the next run retries.
 * - Writes `receipts_version` with the facts.
 *
 * Not in `PIPELINE_NAMES`: callers add it explicitly, so the exported
 * `PipelineName` type does not widen.
 */
export class FactsPipeline implements IEnrichmentPipeline {
  readonly name = "facts";
  readonly field = "facts";

  async enrich(aco: ACO, provider: IEnrichmentProvider, options?: EnrichmentOptions): Promise<EnrichmentResult> {
    const { frontmatter, body } = aco;
    const unchanged = (model: string): EnrichmentResult => ({ aco, fieldUpdated: this.field, confidence: 0, model });

    if (!options?.force && hasValue(frontmatter[this.field])) return unchanged("skipped");

    const source = receiptSourceFor(aco);
    if (!source) return unchanged("skipped");

    const { facts, model } = await extractFacts(source.index, source.title, provider, source);
    if (facts.length === 0) return unchanged(model);

    return {
      aco: {
        frontmatter: {
          ...frontmatter,
          facts,
          receipts_version: RECEIPTS_VERSION,
          provenance: {
            ...readProvenance(frontmatter),
            facts: createProvenanceRecord(model, 0.9, { pipeline: this.name, tool: options?.tool }),
          },
        },
        body,
      },
      fieldUpdated: this.field,
      confidence: 0.9,
      model,
    };
  }
}
