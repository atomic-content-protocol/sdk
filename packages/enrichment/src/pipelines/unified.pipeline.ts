import type { ACO, SourceType } from "@atomic-content-protocol/core";
import {
  getEnrichmentStrategy,
  MIN_BODY_LENGTH_FOR_ENRICHMENT,
  SOURCE_TYPE_MODALITY,
  SOURCE_TYPES,
} from "@atomic-content-protocol/core";
import type { IEnrichmentProvider } from "../providers/provider.interface.js";
import { buildUnifiedPrompt, parseUnifiedOutput, UNIFIED_SCHEMA } from "../utils/prompts.js";
import { createProvenanceRecord } from "../utils/provenance.js";
import { structuredCompleteWithModel } from "../utils/provider-meta.js";
import { isGroundedSummary, withoutSummaryReceipts } from "../utils/summary-receipts.js";
import type { EnrichmentOptions, EnrichmentResult, IEnrichmentPipeline } from "./pipeline.interface.js";
import { hasValue, readProvenance } from "./single-field.pipeline.js";

/**
 * UnifiedPipeline — enriches tags, summary, classification, and key_entities
 * with a **single** LLM call using structured output.
 *
 * This is the preferred pipeline for most use cases: at ~$0.002/ACO it
 * replaces four separate calls with one structured completion.
 *
 * Per-field idempotency: a field that already holds a non-empty value is left
 * untouched unless `force` is true — a value without a provenance record is
 * treated as human-authored and never overwritten implicitly. Empty values
 * (missing, "", []) are (re)generated. If nothing needs generating, the LLM
 * call is skipped entirely.
 *
 * Thin bodies: a text or document body under MIN_BODY_LENGTH_FOR_ENRICHMENT
 * characters (empty, or a placeholder) is never sent to the model. The
 * strategy disables summary, tags, entities and language for it, and
 * classification is not inferred from the title alone either, so the input
 * ACO is returned untouched with `model: "skipped"` and no provenance. Once
 * the body is real, the next run enriches it. `force` does not bypass this.
 *
 * Provenance records the model that actually answered (after any
 * `ProviderRouter` fallback), not the first configured provider.
 */
export class UnifiedPipeline implements IEnrichmentPipeline {
  readonly name = "unified";
  readonly field = "multiple";

  async enrich(aco: ACO, provider: IEnrichmentProvider, options?: EnrichmentOptions): Promise<EnrichmentResult> {
    const { frontmatter, body } = aco;
    const existingProvenance = readProvenance(frontmatter);
    const force = options?.force === true;

    // Determine which fields need enrichment
    const needsTags = force || !hasValue(frontmatter["tags"]);
    // A summary whose receipts still hold belongs to GroundedSummaryPipeline, even under `force`.
    const needsSummary = !isGroundedSummary(aco) && (force || !hasValue(frontmatter["summary"]));
    const needsClassification = force || !hasValue(frontmatter["classification"]);
    const needsEntities = force || !hasValue(frontmatter["key_entities"]);
    const needsLanguage = force || !hasValue(frontmatter["language"]);

    // Short-circuit if nothing to do
    if (!needsTags && !needsSummary && !needsClassification && !needsEntities && !needsLanguage) {
      return {
        aco,
        fieldUpdated: this.field,
        confidence: 0,
        model: "skipped",
      };
    }

    const title = String(frontmatter["title"] ?? "");

    // Validate source_type at runtime — frontmatter is Record<string, unknown>
    // and the cast would crash getEnrichmentStrategy if an unknown value slipped in.
    const rawSourceType = frontmatter["source_type"] ?? "manual";
    const sourceType: SourceType = (SOURCE_TYPES as readonly string[]).includes(rawSourceType as string)
      ? (rawSourceType as SourceType)
      : "manual";

    const strategy = getEnrichmentStrategy(sourceType, body);
    const modality = SOURCE_TYPE_MODALITY[sourceType] ?? "text";

    const newProvenance: Record<string, unknown> = { ...existingProvenance };
    const updatedFields: Record<string, unknown> = { ...frontmatter };

    // Classification is inferred from the body, so it needs a body worth
    // reading: the same threshold the strategy applies to summary, tags,
    // entities and language. Without it (a thin text body) the model would
    // classify from the title alone, and nothing else needs the call.
    const bodyMeetsThreshold = body.trim().length >= MIN_BODY_LENGTH_FOR_ENRICHMENT;

    // Short-circuit: if the only field needing enrichment is classification AND
    // the strategy has a fixed default (or the body is too thin to classify),
    // skip the LLM call entirely.
    const llmNeededForTags = needsTags && strategy.textEnrichment;
    const llmNeededForSummary = needsSummary && strategy.summary;
    const llmNeededForEntities = needsEntities && strategy.textEnrichment;
    const llmNeededForLanguage = needsLanguage && strategy.language;
    const llmNeededForClassification = needsClassification && !strategy.classificationDefault && bodyMeetsThreshold;
    const needsLLM =
      llmNeededForTags ||
      llmNeededForSummary ||
      llmNeededForEntities ||
      llmNeededForLanguage ||
      llmNeededForClassification;

    let model = "skipped";
    let wroteSummary = false;

    if (needsClassification && strategy.classificationDefault) {
      updatedFields["classification"] = strategy.classificationDefault;
      newProvenance["classification"] = createProvenanceRecord("system", 1.0, {
        pipeline: this.name,
        tool: options?.tool,
      });
    }

    if (needsLLM) {
      const prompt = buildUnifiedPrompt(title, body, modality);
      const { result: raw, model: usedModel } = await structuredCompleteWithModel<unknown>(
        provider,
        prompt,
        UNIFIED_SCHEMA,
        { maxTokens: 1_024, temperature: 0.3 }
      );
      // Model output is untrusted: validate + normalise before it touches frontmatter.
      const output = parseUnifiedOutput(raw);
      model = usedModel;

      if (llmNeededForTags && hasValue(output.tags)) {
        updatedFields["tags"] = output.tags;
        newProvenance["tags"] = createProvenanceRecord(model, 0.85, { pipeline: this.name, tool: options?.tool });
      }
      if (llmNeededForSummary && hasValue(output.summary)) {
        updatedFields["summary"] = output.summary;
        wroteSummary = true;
        newProvenance["summary"] = createProvenanceRecord(model, 0.85, { pipeline: this.name, tool: options?.tool });
      }
      if (llmNeededForClassification) {
        updatedFields["classification"] = output.classification;
        newProvenance["classification"] = createProvenanceRecord(model, 0.85, {
          pipeline: this.name,
          tool: options?.tool,
        });
      }
      if (llmNeededForEntities && hasValue(output.key_entities)) {
        updatedFields["key_entities"] = output.key_entities;
        newProvenance["key_entities"] = createProvenanceRecord(model, 0.8, {
          pipeline: this.name,
          tool: options?.tool,
        });
      }
      // Never write language inferred from a filename — only when strategy permits
      // it and the model returned a non-null value.
      if (llmNeededForLanguage && output.language) {
        updatedFields["language"] = output.language;
        newProvenance["language"] = createProvenanceRecord(model, 0.95, { pipeline: this.name, tool: options?.tool });
      }
    }

    // Nothing was written (model returned only empty values, or no field
    // needed work after all): hand back the input untouched with no
    // provenance so callers do not persist a no-op and the next run retries.
    const changed =
      Object.keys(newProvenance).length !== Object.keys(existingProvenance).length ||
      Object.keys(newProvenance).some((k) => newProvenance[k] !== existingProvenance[k]);
    if (!changed) {
      return { aco, fieldUpdated: this.field, confidence: 0, model: needsLLM ? model : "skipped" };
    }

    updatedFields["provenance"] = newProvenance;

    return {
      // §3.17: a summary written without receipts clears any left from an earlier one.
      aco: { frontmatter: wroteSummary ? withoutSummaryReceipts(updatedFields) : updatedFields, body },
      fieldUpdated: this.field,
      confidence: needsLLM ? 0.85 : 1.0,
      model,
    };
  }
}
