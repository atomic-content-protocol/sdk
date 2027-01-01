/**
 * @atomic-content-protocol/enrichment — LLM enrichment pipelines for the Atomic Content Protocol.
 *
 * Quick-start:
 *
 * ```typescript
 * import { ProviderRouter, UnifiedPipeline, BatchEnricher } from '@atomic-content-protocol/enrichment';
 *
 * const router = ProviderRouter.fromConfig({
 *   anthropic: { apiKey: process.env.ANTHROPIC_API_KEY! },
 *   openai:    { apiKey: process.env.OPENAI_API_KEY! },
 * });
 *
 * const enricher = new BatchEnricher(router, [new UnifiedPipeline()]);
 * const enriched = await enricher.enrichOne(myACO);
 * ```
 */

export type { BatchOptions, BatchResult, EnrichOneResult } from "./batch/index.js";
// Batch
export { BatchEnricher } from "./batch/index.js";
// Pipelines
export type {
  Classification,
  EnrichmentOptions,
  EnrichmentResult,
  GeneratedField,
  IEnrichmentPipeline,
  KeyEntity,
  PipelineName,
} from "./pipelines/index.js";
// Pipeline registry (shared by the CLI and MCP server)
export {
  buildPipeline,
  ClassificationPipeline,
  EmbedPipeline,
  ENTITY_TYPES,
  EntityPipeline,
  extractJsonArray,
  FactsPipeline,
  GroundedSummaryPipeline,
  hasValue,
  isPipelineName,
  needsPipeline,
  PIPELINE_NAMES,
  pipelinesNeeded,
  SingleFieldPipeline,
  SummaryPipeline,
  TagPipeline,
  UnifiedPipeline,
  VALID_CLASSIFICATIONS,
} from "./pipelines/index.js";
// Providers
export type {
  AnthropicProviderOptions,
  CompletionOptions,
  IEnrichmentProvider,
  ModelPricing,
  OllamaProviderOptions,
  OpenAIProviderOptions,
  QualityTier,
  StructuredSchema,
} from "./providers/index.js";
// Model catalogue
export {
  AnthropicProvider,
  DEFAULT_EMBEDDING_MODELS,
  DEFAULT_QUALITY,
  MODEL_PRESETS,
  MODEL_PRICING,
  OllamaProvider,
  OpenAIProvider,
  pricingFor,
  QUALITY_TIERS,
} from "./providers/index.js";
export type {
  CircuitBreakerOptions,
  CircuitState,
  CompletionResponse,
  EmbedResponse,
  ProviderConfig,
  RouterOptions,
  StructuredResponse,
} from "./router/index.js";
// Router
export { CircuitBreaker, CircuitOpenError, CircuitTimeoutError, ProviderRouter } from "./router/index.js";
export type {
  AcoReceiptSource,
  CostEstimate,
  CostEstimateOptions,
  EnrichmentDepth,
  ExtractedFacts,
  GroundedSummary,
  ProposedFact,
  ReceiptOrigin,
  UnifiedEnrichmentOutput,
} from "./utils/index.js";
export {
  buildClassificationPrompt,
  buildEntityPrompt,
  buildFactsPrompt,
  buildPickPassagesPrompt,
  buildSummaryPrompt,
  buildTagPrompt,
  buildUnifiedPrompt,
  buildWriteSummaryPrompt,
  createProvenanceRecord,
  DEFAULT_ESTIMATE_MODEL,
  estimateEnrichmentCost,
  extractFacts,
  FACT_TYPES,
  FACTS_SCHEMA,
  FactsOutputSchema,
  formatCostEstimate,
  groundedSummary,
  isGroundedSummary,
  MAX_SUMMARY_CHARS,
  PICK_PASSAGES_SCHEMA,
  parseUnifiedOutput,
  pipelineAttestation,
  RECEIPTS_VERSION,
  receiptSourceFor,
  receiptsVersionFor,
  UNIFIED_SCHEMA,
  UnifiedOutputSchema,
  WRITE_SUMMARY_SCHEMA,
  withoutSummaryReceipts,
} from "./utils/index.js";
// Utilities
export {
  completeWithModel,
  embedWithModel,
  structuredCompleteWithModel,
} from "./utils/provider-meta.js";
