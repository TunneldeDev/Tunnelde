import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

export function generatedFileFailures(paths, tracked, ignored) {
  const failures = [];
  for (const path of paths) {
    if (!/\.gen\.[^/]+$/.test(path))
      failures.push(`${path}: generated file must use the .gen.<suffix> name`);
    if (tracked.has(path)) failures.push(`${path}: generated file is tracked by Git`);
    if (!ignored.has(path)) failures.push(`${path}: generated file is not ignored by Git`);
  }
  return failures;
}

export function ignoredGeneratedFiles(cwd, paths) {
  if (!paths.length) return new Set();
  try {
    const output = execFileSync("git", ["check-ignore", "--no-index", "-z", "--stdin"], {
      cwd,
      input: `${paths.join("\0")}\0`,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    return new Set(output.split("\0").filter(Boolean));
  } catch (error) {
    // Git returns 1 when none of the input paths are ignored.
    if (error.status === 1) return new Set();
    throw new Error(`git check-ignore failed: ${error.message}`, { cause: error });
  }
}

async function collectFiles(directory) {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) files.push(...(await collectFiles(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

async function main() {
  const generated = [
    ...(await collectFiles("src/lib/extensions/contracts/preferences/data")),
    "src/lib/preferences/mapping.gen.ts",
    "src/lib/extensions/contracts/profiles/data/content/values.gen.ts",
    "scripts/contracts/development/sections.gen.json",
  ];
  for (const path of generated)
    assert.ok((await stat(join(root, path))).isFile(), `${path}: missing, run pnpm generate`);
  const tracked = new Set(
    execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).trim().split("\n"),
  );
  const ignored = ignoredGeneratedFiles(root, generated);
  const failures = generatedFileFailures(generated, tracked, ignored);
  for (const failure of failures) console.error(`[generated-files] ${failure}`);
  if (failures.length) process.exitCode = 1;
  else console.log(`[generated-files] ${generated.length} generated files use ignored .gen names`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
