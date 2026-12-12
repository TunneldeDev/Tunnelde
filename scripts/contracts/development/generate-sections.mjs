import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectDevelopmentInventory } from "../../ci/development/development-rule-inventory.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const outputPath = join(root, "scripts/contracts/development/sections.gen.json");
const { inventory, failures } = collectDevelopmentInventory(root);
assert.equal(failures.length, 0, failures.join("\n"));
const expected = `${JSON.stringify(inventory, null, 2)}\n`;
if (process.argv.includes("--check")) {
  assert.ok(
    (await readFile(outputPath, "utf8")) === expected,
    "Outdated development rule index; run pnpm generate",
  );
} else {
  await writeFile(outputPath, expected);
}
