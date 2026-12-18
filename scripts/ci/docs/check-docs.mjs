import { readdir } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootArgument = process.argv.indexOf("--root");
const root =
  rootArgument >= 0
    ? resolve(process.argv[rootArgument + 1])
    : resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const docs = join(root, "docs");
const failures = [];

async function markdownFiles(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...(await markdownFiles(path)));
    else if (entry.name.endsWith(".md")) result.push(path);
  }
  return result;
}

const english = new Set(
  (await markdownFiles(join(docs, "en-us"))).map((path) => relative(join(docs, "en-us"), path)),
);
const chinese = new Set(
  (await markdownFiles(join(docs, "zh-cn"))).map((path) => relative(join(docs, "zh-cn"), path)),
);
for (const path of english) {
  if (!chinese.has(path)) failures.push(`docs/zh-cn/${path}: missing translation path`);
}
for (const path of chinese) {
  if (!english.has(path)) failures.push(`docs/en-us/${path}: missing translation path`);
}

if (failures.length) {
  for (const failure of failures) console.error(`[docs] ${failure}`);
  process.exit(1);
}
console.log("[docs] English and Chinese documentation paths match");
