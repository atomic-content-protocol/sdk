import { z } from "zod";
import { RecheckStatusSchema } from "./recheck.schema.js";

// ---------------------------------------------------------------------------
// Trust fields (§3.18). Every one is a claim by whoever wrote the ACO, not
// proof: a schema checks their shape, and cannot tell who set them.
// ---------------------------------------------------------------------------

/**
 * ATTESTATION_METHODS: the known ways an attester stands behind a statement. Open
 * set, so that an ACO using a later method stays valid here: treat a method that is
 * not in this list as no attestation at all.
 *
 * - `pipeline`: the writer's own extractor picked the passage the statement came from.
 * - `person`: a named person approved the statement.
 * - `domain`: the quoted page is on a domain its owner verified by DNS.
 */
export const ATTESTATION_METHODS = ["pipeline", "person", "domain"] as const;

export type AttestationMethod = (typeof ATTESTATION_METHODS)[number];

/**
 * AttestationSchema: who stands behind a fact, a summary sentence or the whole
 * ACO (§3.18). On input you did not write, call `withoutUnearnedClaims` first.
 */
export const AttestationSchema = z
  .object({
    /** The software (`pipeline`), the person (`person`) or the verified domain (`domain`). */
    by: z.string().min(1),
    /** One of `ATTESTATION_METHODS`, or a later one this version does not know. */
    method: z.string().min(1),
    /** When it was attested: ISO 8601 date and time, with `Z` or a `±hh:mm` offset. */
    at: z.iso.datetime({ offset: true }),
  })
  .passthrough();

export type Attestation = z.infer<typeof AttestationSchema>;

/**
 * ReceiptRecheckSchema: one entry of a receipt's `checks`, a recheck against the
 * live page (§3.18). `extractor` names the extractor that read the page; only a
 * `cannot_check` may leave it out, since then there may be no text at all.
 */
export const ReceiptRecheckSchema = z
  .object({
    /** When the page was read again: ISO 8601 date and time, with `Z` or a `±hh:mm` offset. */
    at: z.iso.datetime({ offset: true }),
    status: RecheckStatusSchema,
    extractor: z.string().min(1).optional(),
  })
  .passthrough()
  .refine((c) => c.extractor !== undefined || c.status === "cannot_check", {
    message: "extractor is required unless status is cannot_check",
    path: ["extractor"],
  });

export type ReceiptRecheck = z.infer<typeof ReceiptRecheckSchema>;
