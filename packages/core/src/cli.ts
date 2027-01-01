#!/usr/bin/env node
/**
 * acp-check <https://page> [--json]
 *
 * Exit code: 0 when the object is valid and every claim holds up, 1 when not, 2 when the page could
 * not be read or the command was used wrongly.
 */
import { parseArgs } from "node:util";
import { checkPage } from "./check-page.js";
import { passed, report } from "./report.js";

const USAGE = "Usage: acp-check <https://page> [--json]";

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { json: { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false } },
  });
  const [url] = positionals;
  if (values.help) {
    console.log(USAGE);
  } else if (!url || positionals.length > 1) {
    console.error(USAGE);
    process.exitCode = 2;
  } else {
    const check = await checkPage(url);
    console.log(values.json ? JSON.stringify(check, null, 2) : report(check));
    process.exitCode = passed(check) ? 0 : 1;
  }
} catch (err: unknown) {
  // An error can quote an address the page chose.
  console.error((err instanceof Error ? err.message : String(err)).replace(/[\p{Cc}\p{Cf}]/gu, " "));
  process.exitCode = 2;
}
