import type { ACO } from "@atomic-content-protocol/core";
import type { IEnrichmentProvider } from "../providers/provider.interface.js";
import { buildSummaryPrompt } from "../utils/prompts.js";
import { completeWithModel } from "../utils/provider-meta.js";
import { isGroundedSummary, withoutSummaryReceipts } from "../utils/receipt-source.js";
import type { EnrichmentOptions, EnrichmentResult } from "./pipeline.interface.js";
import { type GeneratedField, SingleFieldPipeline } from "./single-field.pipeline.js";

/** Spec limit for `summary` (ACP §3). */
const MAX_SUMMARY_CHARS = 500;

/**
 * SummaryPipeline — generates a 2-sentence summary of ACO content.
 *
 * Idempotent: leaves an existing non-empty `summary` alone unless `force` is set.
 * A summary with receipts (`GroundedSummaryPipeline`) is left alone even with
 * `force`; a summary this pipeline writes clears any old `receipts.summary`.
 */
export class SummaryPipeline extends SingleFieldPipeline<string> {
  readonly name = "summary";
  readonly field = "summary";

  override async enrich(
    aco: ACO,
    provider: IEnrichmentProvider,
    options?: EnrichmentOptions
  ): Promise<EnrichmentResult> {
    if (isGroundedSummary(aco.frontmatter)) {
      return { aco, fieldUpdated: this.field, confidence: 0, model: "skipped" };
    }
    const result = await super.enrich(aco, provider, options);
    if (result.aco === aco || result.model === "skipped") return result;
    return { ...result, aco: { ...result.aco, frontmatter: withoutSummaryReceipts(result.aco.frontmatter) } };
  }

  protected async generate(
    aco: ACO,
    provider: IEnrichmentProvider,
    _options?: EnrichmentOptions
  ): Promise<GeneratedField<string> | null> {
    const title = String(aco.frontmatter["title"] ?? "");
    const { result, model } = await completeWithModel(provider, buildSummaryPrompt(title, aco.body), {
      maxTokens: 256,
      temperature: 0.3,
    });

    const summary = result.trim().replace(/\s+/g, " ").slice(0, MAX_SUMMARY_CHARS);
    if (!summary) return null;

    return { value: summary, confidence: 0.85, model };
  }
}
