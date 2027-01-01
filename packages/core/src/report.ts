import type { ClaimVerdict, PageCheck } from "./check-page.js";

const VERDICTS: Record<ClaimVerdict, string> = {
  confirmed: "CONFIRMED     the quote is on the page and contains this",
  quote_found: "QUOTE FOUND   read it to judge if it supports the sentence",
  not_in_quote: "NOT IN QUOTE  the quote is on the page, but does not say this",
  quote_gone: "QUOTE GONE    the page does not have this quote",
  cannot_check: "CANNOT CHECK  the page could not be read well enough",
};

/** One line, without the control and direction characters that could rewrite a terminal. */
const safe = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();

/** True when the object is valid and no claim failed or was left unchecked. */
export const passed = (check: PageCheck): boolean =>
  check.status === "checked" &&
  check.claims.every(({ verdict }) => verdict === "confirmed" || verdict === "quote_found");

/** The result of `checkPage` as plain text. */
export function report(check: PageCheck): string {
  const lines = [`Page     ${safe(check.page)}`];
  if (check.status === "no_link") {
    return [...lines, 'Object   none: the page has no link with rel="alternate" and type="text/markdown"'].join("\n");
  }
  lines.push(`Object   ${safe(check.object)}`);
  if (check.status === "not_an_object") {
    return [...lines, "Result   ordinary Markdown, not an Atomic Content Object"].join("\n");
  }
  if (check.status === "invalid") {
    return [...lines, "Result   not a valid object", ...check.errors.map((error) => `  - ${safe(error)}`)].join("\n");
  }

  const source = check.source_url && URL.canParse(check.source_url) ? new URL(check.source_url).host : undefined;
  const about = source && source !== check.speaker ? `, about a page on ${source}` : "";
  lines.push(`Speaker  ${check.speaker}${about}`);
  if (check.title) lines.push(`Title    ${safe(check.title)}`);
  lines.push("Result   valid object", ...check.warnings.map((warning) => `  warning: ${safe(warning)}`));
  if (check.claims.length === 0) return [...lines, "", "It has no receipts, so there is nothing to check."].join("\n");

  for (const { type, text, verdict, receipts } of check.claims) {
    lines.push("", `${type ? `${safe(type)}: ` : ""}${safe(text)}`, `  ${VERDICTS[verdict]}`);
    for (const { receipt, result } of receipts) {
      lines.push(`  "${safe(receipt.quote)}"`, `  ${safe(receipt.url)}`);
      if (result.status === "cannot_check") lines.push(`  ${safe(result.detail ?? result.reason)}`);
    }
  }
  const good = check.claims.filter(({ verdict }) => verdict === "confirmed" || verdict === "quote_found").length;
  lines.push(
    "",
    `${good} of ${check.claims.length} claims hold up. That means the source says it, not that it is true.`
  );
  return lines.join("\n");
}
