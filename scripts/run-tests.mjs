#!/usr/bin/env node
/**
 * Run all tests/*.test.ts and tests/*.test.mjs with Node's built-in test runner.
 * Used by `npm test` (CI and local) so every tests/*.test.* file stays covered.
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const testsDir = join(repoRoot, "tests");
const testFiles = readdirSync(testsDir)
  .filter((name) => name.endsWith(".test.ts") || name.endsWith(".test.mjs"))
  .sort()
  .map((name) => join("tests", name).replace(/\\/g, "/"));

if (testFiles.length === 0) {
  console.error("run-tests: no tests/*.test.ts or tests/*.test.mjs files found");
  process.exit(1);
}

const watch = process.argv.includes("--watch");
const nodeArgs = [
  "--experimental-strip-types",
  "--test",
  ...(watch ? ["--watch"] : []),
  ...testFiles,
];

execFileSync(process.execPath, nodeArgs, { stdio: "inherit", cwd: repoRoot });
