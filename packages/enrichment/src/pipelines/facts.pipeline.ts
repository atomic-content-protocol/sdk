import type { ACO } from "@atomic-content-protocol/core";
import type { IEnrichmentProvider } from "../providers/provider.interface.js";
import { extractFacts } from "../utils/facts.js";
import { createProvenanceRecord } from "../utils/provenance.js";
import { pipelineAttestation, receiptSourceFor, receiptsVersionFor } from "../utils/receipt-source.js";
import type { EnrichmentOptions, EnrichmentResult, IEnrichmentPipeline } from "./pipeline.interface.js";
import { hasValue, readProvenance } from "./single-field.pipeline.js";

/**
 * FactsPipeline — fills `facts` (§3.17) with facts the body states, each with a
 * receipt that quotes the body. See `extractFacts` for what is kept.
 *
 * - Idempotent: an existing non-empty `facts` is left alone unless `force` is set.
 * - Only for a link whose page was fetched (`receiptSourceFor`); otherwise no model call.
 * - When no fact survives (or the output is malformed), the ACO is returned
 *   unchanged with no provenance, so the next run retries. With `force`, the
 *   old facts then stay.
 * - Writes `receipts_version` with the facts, and `attested_by` on each with `attest`.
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

    const attested_by = options?.attest ? pipelineAttestation(options.tool) : undefined;

    return {
      aco: {
        frontmatter: {
          ...frontmatter,
          facts: attested_by ? facts.map((fact) => ({ ...fact, attested_by })) : facts,
          receipts_version: receiptsVersionFor(frontmatter),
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
