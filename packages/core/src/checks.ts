import { computeContentHash } from "./utils/hash.js";

/**
 * A validation finding: an error (the object is invalid) or a warning (the
 * object is valid but does not follow the spec's guidance).
 */
export interface ValidationIssue {
  /** Dot-notation path to the field (e.g. `"author.id"`, `"tags.0"`). */
  path: string;
  /** Human-readable description of the problem. */
  message: string;
}

/** ISO 8601 date-time with a timezone designator, as §3.2 requires for `created`. */
const ISO_8601_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;

const isIsoTimestamp = (value: string) => ISO_8601_WITH_ZONE.test(value) && !Number.isNaN(Date.parse(value));

/** Companion fields the spec requires per source type (§3.3, Validation Rules). */
const COMPANIONS: Record<string, string> = {
  link: "source_url",
  converted_pdf: "source_file",
  converted_doc: "source_file",
  converted_video: "media",
  llm_capture: "source_context",
};

/** Display caps the spec recommends (§3.7, §3.12) but does not enforce. */
const RECOMMENDED_MAX_TAGS = 20;
const RECOMMENDED_MAX_SUMMARY = 500;

/**
 * Spec rules that are reported as warnings: the object stays valid. They were
 * never enforced, and making them errors would reject objects that validated
 * before. Missing companion fields, timestamps without a timezone and the
 * tag/summary display caps all land here.
 */
export function acoWarnings(frontmatter: Record<string, unknown>): ValidationIssue[] {
  const warnings: ValidationIssue[] = [];

  for (const field of ["created", "modified", "expiration"] as const) {
    const value = frontmatter[field];
    if (typeof value === "string" && !isIsoTimestamp(value)) {
      warnings.push({
        path: field,
        message: `"${value}" is not an ISO 8601 timestamp with a timezone designator, such as 2026-02-23T10:30:00Z`,
      });
    }
  }

  const sourceType = frontmatter["source_type"];
  const companion = typeof sourceType === "string" ? COMPANIONS[sourceType] : undefined;
  if (companion && (frontmatter[companion] === undefined || frontmatter[companion] === null)) {
    warnings.push({ path: companion, message: `source_type "${sourceType}" requires ${companion}` });
  }

  const tags = frontmatter["tags"];
  if (Array.isArray(tags) && tags.length > RECOMMENDED_MAX_TAGS) {
    warnings.push({
      path: "tags",
      message: `${tags.length} tags; the spec recommends at most ${RECOMMENDED_MAX_TAGS}`,
    });
  }

  const summary = frontmatter["summary"];
  if (typeof summary === "string" && summary.length > RECOMMENDED_MAX_SUMMARY) {
    warnings.push({
      path: "summary",
      message: `${summary.length} characters; the spec recommends at most ${RECOMMENDED_MAX_SUMMARY}`,
    });
  }

  warnings.push(...staleSummaryReceipts(frontmatter));

  return warnings;
}

/**
 * Summary receipts that no longer fit the summary (§3.17): the summary is missing,
 * or a sentence's stored text is no longer at its offsets because someone edited
 * the summary after the receipts were made. Shapes the schema rejects are skipped.
 */
function staleSummaryReceipts(frontmatter: Record<string, unknown>): ValidationIssue[] {
  const receipts = frontmatter["receipts"];
  if (typeof receipts !== "object" || receipts === null) return [];
  const sentences = (receipts as Record<string, unknown>)["summary"];
  if (!Array.isArray(sentences) || sentences.length === 0) return [];

  const summary = frontmatter["summary"];
  if (typeof summary !== "string") {
    return [{ path: "receipts.summary", message: "receipts for a summary the ACO does not have" }];
  }

  const warnings: ValidationIssue[] = [];
  let previousEnd = 0;
  sentences.forEach((sentence, i) => {
    if (typeof sentence !== "object" || sentence === null) return;
    const { start, end, text } = sentence as Record<string, unknown>;
    if (typeof start !== "number" || typeof end !== "number" || typeof text !== "string") return;
    if (summary.slice(start, end) !== text) {
      warnings.push({
        path: `receipts.summary.${i}`,
        message: "no longer matches the summary: the summary changed after its receipts were made",
      });
    } else if (start < previousEnd) {
      warnings.push({
        path: `receipts.summary.${i}`,
        message: "overlaps or comes before the previous sentence; entries must be in summary order",
      });
    }
    previousEnd = Math.max(previousEnd, end);
  });
  return warnings;
}

/**
 * The error for a `content_hash` that does not match `body`, or null when it
 * matches, is absent, or is malformed (the schema reports a malformed hash).
 * §3.5 and Validation Rules: the hash MUST match the content body.
 */
export function contentHashIssue(frontmatter: Record<string, unknown>, body: string): ValidationIssue | null {
  const stored = frontmatter["content_hash"];
  if (typeof stored !== "string" || !/^sha256:[0-9a-f]+$/i.test(stored)) return null;
  const actual = computeContentHash(body);
  if (stored.toLowerCase() === actual) return null;
  return {
    path: "content_hash",
    message: `does not match the body (body hashes to ${actual}): the body changed after it was hashed`,
  };
}
