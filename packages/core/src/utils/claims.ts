import { type AttestationMethod, AttestationSchema } from "../schema/trust.schema.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface UnearnedClaimsOptions {
  /**
   * Attestation methods this caller may claim, because you checked it yourself
   * (the signed-in approver, the verified domain). Default: none. `pipeline`
   * cannot be allowed: only the software that made a statement can say so.
   */
  allow?: readonly Exclude<AttestationMethod, "pipeline">[];
}

/**
 * A copy of caller-supplied frontmatter without the trust claims (§3.18) the
 * caller is not entitled to make. Call it on every ACO you did not write, before
 * you store it or add your own claims: the schema checks only the shape of
 * `attested_by`, so a caller can write `method: pipeline` and still be valid.
 *
 * - `attested_by` goes from the ACO, its facts, its summary sentences and its
 *   receipts, unless it is well-formed and its method is in `allow`.
 * - `first_party` and `checks` go from every receipt: set them from what you know
 *   and what you rechecked yourself.
 *
 * The receipts and facts stay. They are not checked here: use `verifyReceipt` and
 * `isStatedIn`, or drop them.
 */
export function withoutUnearnedClaims(
  frontmatter: Record<string, unknown>,
  options: UnearnedClaimsOptions = {}
): Record<string, unknown> {
  const allowed = new Set<string>(options.allow);
  // The type forbids it; this holds for untyped callers too.
  allowed.delete("pipeline");

  const attested = (value: unknown): unknown => {
    if (!isRecord(value) || !("attested_by" in value)) return value;
    const claim = AttestationSchema.safeParse(value["attested_by"]);
    if (claim.success && allowed.has(claim.data.method)) return value;
    const { attested_by: _dropped, ...rest } = value;
    return rest;
  };
  const receipt = (value: unknown): unknown => {
    const kept = attested(value);
    if (!isRecord(kept)) return kept;
    const { first_party: _firstParty, checks: _checks, ...rest } = kept;
    return rest;
  };
  /** A fact, a correction or a summary sentence: its own claim, and those on its receipts. */
  const statement = (value: unknown): unknown => {
    const kept = attested(value);
    if (!isRecord(kept)) return kept;
    return {
      ...kept,
      ...("receipt" in kept ? { receipt: receipt(kept["receipt"]) } : {}),
      ...(Array.isArray(kept["receipts"]) ? { receipts: kept["receipts"].map(receipt) } : {}),
    };
  };
  const statements = (value: unknown): unknown => (Array.isArray(value) ? value.map(statement) : value);

  const out = { ...(attested(frontmatter) as Record<string, unknown>) };
  for (const field of ["facts", "corrections"]) {
    if (field in out) out[field] = statements(out[field]);
  }
  const receipts = out["receipts"];
  if (isRecord(receipts)) {
    // Keys other than `summary` are not defined yet; the same shape is cleaned the same way.
    out["receipts"] = Object.fromEntries(Object.entries(receipts).map(([key, value]) => [key, statements(value)]));
  }
  return out;
}
