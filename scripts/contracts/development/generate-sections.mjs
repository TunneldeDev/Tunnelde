import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectSources } from "../../ci/development-rule-sources.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const sourcePath = join(root, "scripts/contracts/development/sections.source.json");
const outputPath = join(root, "scripts/contracts/development/sections.gen.json");
const classifications = JSON.parse(await readFile(sourcePath, "utf8"));
const sources = collectSources(root);
const generated = {};

assert.deepEqual(Object.keys(classifications).sort(), Object.keys(sources).sort(), "Development source documents changed");
for (const [path, sections] of Object.entries(sources)) {
  const recorded = classifications[path];
  assert.ok(recorded, `Missing section classifications for ${path}`);
  assert.deepEqual(Object.keys(recorded).sort(), sections.map(({ heading }) => heading).sort(), `Section classifications changed for ${path}`);
  generated[path] = Object.fromEntries(
    sections.map(({ heading, digest }) => [heading, { ...recorded[heading], digest }]),
  );
}

const expected = `${JSON.stringify(generated, null, 2)}\n`;
if (process.argv.includes("--check")) {
  assert.equal(await readFile(outputPath, "utf8"), expected, "Outdated development section inventory");
} else {
  await writeFile(outputPath, expected);
}
