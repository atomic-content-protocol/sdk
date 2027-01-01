import { z } from "zod";

/**
 * RECHECK_STATUSES: what a recheck of a receipt against the live page can say.
 *
 * - `verified`: same extractor, same source text, quote at its offsets.
 * - `still_stated`: the source text or extractor changed, the exact quote is still on the page.
 * - `gone`: the page was read, by the same extractor, and the quote is not on it.
 * - `cannot_check`: no answer either way. Never a pass.
 */
export const RECHECK_STATUSES = ["verified", "still_stated", "gone", "cannot_check"] as const;

export const RecheckStatusSchema = z.enum(RECHECK_STATUSES);

export type RecheckStatus = z.infer<typeof RecheckStatusSchema>;
