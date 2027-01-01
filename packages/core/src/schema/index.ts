// ---------------------------------------------------------------------------
// ACP Core Schema — public exports
// ---------------------------------------------------------------------------

export type {
  ACOEnvelope,
  ACOFrontmatter,
  ACOTokenCounts,
  Author,
  KeyEntity,
  Media,
  SourceContext,
  SourceType,
} from "./aco.schema.js";
// ACO (Atomic Content Object)
export {
  ACOEnvelopeSchema,
  ACOFrontmatterSchema,
  SOURCE_TYPES,
} from "./aco.schema.js";
export type { CollectionFrontmatter } from "./collection.schema.js";
// Collection
export { CollectionFrontmatterSchema } from "./collection.schema.js";
// Shared fragments
export { AuthorSchema, TokenCountsSchema } from "./common.schema.js";
export type { ContainerFrontmatter } from "./container.schema.js";
// Container
export { ContainerFrontmatterSchema } from "./container.schema.js";
export type { CoreRelType, RelationshipEdge } from "./edge.schema.js";
// Relationship edges
export {
  CORE_REL_TYPES,
  RelationshipEdgeSchema,
} from "./edge.schema.js";
export type { ProvenanceMap, ProvenanceRecord } from "./provenance.schema.js";
// Provenance
export {
  ProvenanceMapSchema,
  ProvenanceRecordSchema,
} from "./provenance.schema.js";
export type {
  Correction,
  CorrectionStatus,
  Fact,
  Receipt,
  Receipts,
  SummarySentenceReceipts,
} from "./receipt.schema.js";
// Receipts
export {
  CORRECTION_STATUSES,
  CorrectionSchema,
  FactSchema,
  MAX_FACTS,
  MAX_RECEIPT_QUOTE_CHARS,
  MAX_RECEIPTS_PER_SENTENCE,
  ReceiptSchema,
  ReceiptsSchema,
  SummarySentenceReceiptsSchema,
} from "./receipt.schema.js";
export type { RecheckStatus } from "./recheck.schema.js";
// Live recheck of a receipt
export { RECHECK_STATUSES, RecheckStatusSchema } from "./recheck.schema.js";
export type { Attestation, AttestationMethod, ReceiptRecheck } from "./trust.schema.js";
// Trust fields
export { ATTESTATION_METHODS, AttestationSchema, ReceiptRecheckSchema } from "./trust.schema.js";
