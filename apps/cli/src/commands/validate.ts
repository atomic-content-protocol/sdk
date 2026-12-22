import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { ACO } from "@atomic-content-protocol/core";
import { parseACO, validateACO } from "@atomic-content-protocol/core";
import chalk from "chalk";
import { Command } from "commander";
import { loadConfig } from "../utils/config.js";
import { CliError, EXIT } from "../utils/errors.js";
import { startSpinner } from "../utils/spinner.js";
import { createStorage } from "../utils/storage.js";

type Issue = { path: string; message: string };

interface Report {
  total: number;
  valid: number;
  invalid: Array<{ id: string; errors: Issue[] }>;
  /** Spec guidance not followed. Reported, never counted as invalid. */
  warnings: Array<{ id: string; warnings: Issue[] }>;
}

/** Validates frontmatter and checks `content_hash` against the body. */
function addToReport(report: Report, id: string, frontmatter: Record<string, unknown>, body: string): void {
  const result = validateACO(frontmatter, body);
  if (result.valid) report.valid++;
  else report.invalid.push({ id, errors: result.errors ?? [] });
  if (result.warnings.length > 0) report.warnings.push({ id, warnings: result.warnings });
}

async function validateFile(file: string): Promise<Report> {
  const raw = await readFile(file, "utf-8");
  const { frontmatter, body } = parseACO(raw);
  const report: Report = { total: 1, valid: 0, invalid: [], warnings: [] };
  addToReport(report, String(frontmatter["id"] ?? file), frontmatter, body);
  return report;
}

function validateACOs(acos: ACO[]): Report {
  const report: Report = { total: acos.length, valid: 0, invalid: [], warnings: [] };
  for (const aco of acos) {
    addToReport(report, String(aco.frontmatter["id"] ?? "unknown"), aco.frontmatter, aco.body);
  }
  return report;
}

export const validateCommand = new Command("validate")
  .argument("[path]", "vault directory or a single ACO .md file (default: current vault)")
  .description(
    "Validate ACOs against the ACP schema and check content_hash against the body. Exit code 3 if any are invalid; warnings do not fail."
  )
  .option("--json", "Print the report as JSON", false)
  .action(async (path: string | undefined, options: { json: boolean }, cmd: Command) => {
    const target = path ? resolve(path) : undefined;
    let report: Report;

    if (target && (await stat(target).catch(() => null))?.isFile()) {
      report = await validateFile(target);
    } else {
      const { config } = await loadConfig(target ?? (cmd.optsWithGlobals()["vault"] as string | undefined));
      const storage = createStorage(config);
      const spinner = options.json ? null : startSpinner("Scanning vault...");
      // Validate what is on disk, not what the index remembers: files added
      // or edited by hand must be checked too, so rebuild the index first.
      await storage.rebuildIndex();
      const acos = await storage.listACOs();
      spinner?.succeed(`Found ${acos.length} ACOs`);
      report = validateACOs(acos);
    }

    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log();
      console.log(chalk.green(`  Valid:   ${report.valid}`));
      if (report.invalid.length > 0) {
        console.log(chalk.red(`  Invalid: ${report.invalid.length}`));
        console.log();
        for (const item of report.invalid) {
          console.log(chalk.red(`  ${item.id}:`));
          for (const e of item.errors) console.log(chalk.dim(`    ${e.path}: ${e.message}`));
        }
      } else {
        console.log(chalk.green("\n  All ACOs are valid."));
      }
      if (report.warnings.length > 0) {
        console.log();
        console.log(chalk.yellow(`  Warnings: ${report.warnings.length} ACO(s)`));
        for (const item of report.warnings) {
          console.log(chalk.yellow(`  ${item.id}:`));
          for (const w of item.warnings) console.log(chalk.dim(`    ${w.path}: ${w.message}`));
        }
      }
    }

    if (report.invalid.length > 0) {
      throw new CliError(`${report.invalid.length} invalid ACO(s)`, EXIT.INVALID);
    }
  });
