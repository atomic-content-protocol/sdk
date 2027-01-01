import { acoWarnings, contentHashIssue, type ValidationIssue } from "./checks.js";
import { ACOFrontmatterSchema } from "./schema/aco.schema.js";

/**
 * validateACO — validate an ACO frontmatter record against the ACOFrontmatterSchema.
 *
 * This is a non-throwing alternative to parsing with schema validation.
 * Use it when you want to report errors to the user rather than crash.
 *
 * Pass the body as well to verify `content_hash` against it: a body edited
 * after hashing is then invalid (§3.5). Without a body the hash is not checked.
 *
 * `warnings` lists spec guidance the object does not follow (missing companion
 * fields for its source type, timestamps that are not ISO 8601 with a timezone,
 * more than 20 tags, a summary over 500 characters). Warnings never make an
 * object invalid.
 *
 * @param frontmatter  The raw frontmatter record to validate.
 * @param body         The Markdown body, when `content_hash` should be checked.
 * @returns            `{ valid: true, errors: null, warnings }` on success,
 *                     `{ valid: false, errors: [...], warnings }` on failure.
 */
export function validateACO(
  frontmatter: Record<string, unknown>,
  body?: string
): {
  valid: boolean;
  errors: ValidationIssue[] | null;
  warnings: ValidationIssue[];
} {
  const result = ACOFrontmatterSchema.safeParse(frontmatter);
  const warnings = acoWarnings(frontmatter);

  const errors: ValidationIssue[] = result.success
    ? []
    : result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      }));
  const hashIssue = body === undefined ? null : contentHashIssue(frontmatter, body);
  if (hashIssue) errors.push(hashIssue);

  return errors.length === 0 ? { valid: true, errors: null, warnings } : { valid: false, errors, warnings };
}
