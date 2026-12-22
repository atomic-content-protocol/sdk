#!/usr/bin/env node
// Pack-check publishable packages without publishing them.
//
//   node scripts/check-pack.mjs packages/core packages/web ...
//
// For each package directory, runs `npm pack --dry-run --json` and fails when
// the tarball would be broken: a file that package.json points at (main,
// module, types, bin, every exports target) is missing, or a `files` entry
// matches nothing. Run it after the build, since dist/ is what gets packed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const strip = (p) => p.replace(/^\.\//, "");

/** Every file path package.json promises to consumers. Patterns with `*` are skipped. */
function promisedFiles(pkg) {
  const out = new Set();
  const add = (value) => {
    if (typeof value === "string") {
      if (!value.includes("*")) out.add(strip(value));
    } else if (value && typeof value === "object") {
      for (const v of Object.values(value)) add(v);
    }
  };
  for (const field of ["main", "module", "types", "typings", "bin", "exports"]) add(pkg[field]);
  return out;
}

let failed = false;
for (const dir of process.argv.slice(2)) {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const [packed] = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json"], { cwd: dir, encoding: "utf8" }));
  const files = new Set(packed.files.map((f) => f.path));

  const problems = [];
  for (const file of promisedFiles(pkg)) {
    if (!files.has(file)) problems.push(`package.json points at ${file}, which is not in the tarball`);
  }
  for (const entry of pkg.files ?? []) {
    const e = strip(entry).replace(/\/$/, "");
    if (![...files].some((f) => f === e || f.startsWith(`${e}/`))) {
      problems.push(`"files" entry ${entry} matches nothing`);
    }
  }

  console.log(`${packed.name} ${packed.version}: ${packed.files.length} files, ${(packed.size / 1024).toFixed(0)}kB`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  if (problems.length > 0) failed = true;
}

if (failed) {
  console.error("\nPack check failed: these packages would publish broken files.");
  process.exit(1);
}
