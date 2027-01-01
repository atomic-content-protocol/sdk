// Browser-only mode: pasted ACO against pasted page text. Nothing leaves the page.
import {
  approximateTokenCount,
  computeContentHash,
  type Receipt,
  type RecheckResult,
  recheckAgainstText,
} from "@atomic-content-protocol/core";
import { type CheckResponse, checkedClaims, factsFirst, parseJson, quotesOf, readInput } from "./claims.ts";

const PASTED = "pasted-text";

function recheckPasted(receipt: Receipt, pasted: string): RecheckResult {
  // The same hash means the same text, however it got here, so the receipt's own extractor applies.
  // Text copied from a browser has line breaks the SDK's extraction turns into spaces, so that form is tried too.
  const forms = [pasted, pasted.replace(/\s+/g, " ")];
  const same = forms.find((text) => computeContentHash(text) === receipt?.content_hash);
  if (same !== undefined) return recheckAgainstText(receipt, { text: same, extractor: receipt.extractor });
  const [asPasted, collapsed] = forms.map((text) => recheckAgainstText(receipt, { text, extractor: PASTED }));
  return (asPasted?.status === "still_stated" ? asPasted : collapsed) as RecheckResult;
}

export function checkInBrowser(acoJson: string, pageText: string): CheckResponse {
  const input = readInput(parseJson(acoJson));
  const results = quotesOf(input.claims).map((ref) => recheckPasted(ref.receipt, pageText));
  const text = factsFirst(input);
  return {
    ...(input.title ? { title: input.title } : {}),
    claims: checkedClaims(input.claims, results, (_ref, result) => {
      if (result.status === "gone") return "The exact quote is not in the text you pasted.";
      if (result.status !== "cannot_check") return undefined;
      if (result.reason === "blocked_or_thin") return "The pasted text is too short to judge. Paste the whole page.";
      if (result.reason === "extractor_changed") return "The exact quote is not in the text you pasted.";
      return undefined;
    }),
    unbacked: input.unbacked,
    pages: { read: 1, total: 1 },
    tokens: {
      html: null,
      markdown: approximateTokenCount(pageText),
      facts_first: approximateTokenCount(text),
    },
    facts_first: text,
  };
}
