import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  computeContentHash,
  isStatedIn,
  type Receipt,
  type RecheckSource,
  recheckAgainstText,
  recheckReceipt,
  SPEC_VERSION,
  validateACO,
  verifyReceipt,
} from "@atomic-content-protocol/core";
import { Ajv2020 } from "ajv/dist/2020.js";
import { jsonSchemas } from "./schemas.ts";

interface Cases {
  spec_version: string;
  validate: { name: string; object: Record<string, unknown>; valid: boolean; json_schema_catches?: boolean }[];
  hash: { name: string; text: string; content_hash: string }[];
  verify_receipt: { name: string; text: string; receipt: Receipt; expected: string }[];
  recheck: { name: string; receipt: Receipt; page: RecheckSource | null; expected: string }[];
  stated: { name: string; value: string; quote: string; expected: boolean }[];
}

const publicFile = (path: string) => fileURLToPath(new URL(`../public/${path}`, import.meta.url));
const cases: Cases = JSON.parse(readFileSync(publicFile(`conformance/${SPEC_VERSION}/cases.json`), "utf8"));

test("the published JSON Schemas are current (npm run schemas)", () => {
  for (const [path, text] of Object.entries(jsonSchemas())) {
    assert.ok(existsSync(publicFile(path)), `${path} is missing`);
    assert.equal(readFileSync(publicFile(path), "utf8"), text, `${path} is out of date`);
  }
});

test("the cases are for the current spec version", () => assert.equal(cases.spec_version, SPEC_VERSION));

const schema = JSON.parse(readFileSync(publicFile(`schema/${SPEC_VERSION}/aco.schema.json`), "utf8"));
// Formats are annotations in JSON Schema 2020-12 unless a validator opts in, so they are not relied on.
const matchesSchema = new Ajv2020({ strict: true, validateFormats: false }).compile(schema);

for (const { name, object, valid, json_schema_catches } of cases.validate) {
  test(`validate: ${name}`, () => {
    assert.equal(validateACO(object).valid, valid, "core");
    assert.equal(matchesSchema(object), valid || json_schema_catches === false, "JSON Schema");
  });
}

for (const { name, text, content_hash } of cases.hash) {
  test(`hash: ${name}`, () => assert.equal(computeContentHash(text), content_hash));
}

for (const { name, text, receipt, expected } of cases.verify_receipt) {
  test(`verify: ${name}`, () => {
    const result = verifyReceipt(receipt, text);
    assert.equal(result.ok ? "ok" : result.reason, expected);
  });
}

for (const { name, receipt, page, expected } of cases.recheck) {
  test(`recheck: ${name}`, async () => {
    const result = page
      ? recheckAgainstText(receipt, page)
      : await recheckReceipt(receipt, { fetchPage: () => Promise.reject(new Error("unreadable")) });
    assert.equal(result.status, expected);
  });
}

for (const { name, value, quote, expected } of cases.stated) {
  test(`stated: ${name}`, () => assert.equal(isStatedIn(value, quote), expected));
}
