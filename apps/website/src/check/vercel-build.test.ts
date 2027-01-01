// Vercel compiles each file the function needs to .js and leaves the import paths to the tsconfig.
// node --test runs the .ts files as they are, so only this test sees a path that is missing once deployed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const site = fileURLToPath(new URL("../..", import.meta.url));

test("the function's relative imports name compiled files", () => {
  const { config } = ts.readConfigFile(resolve(site, "tsconfig.json"), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, site);
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { ...options, noEmit: false },
    });
    for (const { fileName } of ts.preProcessFile(outputText).importedFiles) {
      if (!fileName.startsWith(".")) continue;
      assert.match(fileName, /\.js$/, `${file} imports ${fileName}`);
      const source = resolve(dirname(file), fileName.replace(/\.js$/, ".ts"));
      assert.ok(existsSync(source), `${source} does not exist`);
      visit(source);
    }
  };
  visit(resolve(site, "api/check.ts"));
  assert.ok(seen.size > 1, "no relative import was checked");
});
