#!/usr/bin/env node
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogueProblems, flattenCatalogue } from "./i18n-catalogues.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const directory = join(root, "src/i18n");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const registry = read(join(directory, "locales.json"));
const locales = Object.keys(registry);
const problems = [];
for (const [locale, entry] of Object.entries(registry)) {
  if (
    new Intl.Locale(locale).baseName !== locale ||
    !entry.name?.trim() ||
    entry.language !== new Intl.Locale(locale).language
  ) {
    problems.push(`${locale}: invalid locale registration`);
  }
}
for (const folder of [directory, join(directory, "native")]) {
  const reference = read(join(folder, "en-US.json"));
  const native = folder.endsWith("native");
  for (const locale of locales) {
    try {
      problems.push(
        ...catalogueProblems(reference, read(join(folder, `${locale}.json`)), locale, {
          native,
        }).map((problem) => `${native ? "native " : ""}${locale}: ${problem}`),
      );
    } catch (error) {
      problems.push(`${locale}: ${error.message}`);
    }
  }
  for (const name of readdirSync(folder).filter((name) => /^[a-z]{2}-[A-Z]{2}\.json$/.test(name))) {
    if (!locales.includes(name.slice(0, -5))) problems.push(`${name}: unregistered catalogue`);
  }
}
const nativeSource = readFileSync(join(root, "src-tauri/src/platform/locale/messages.rs"), "utf8");
for (const locale of locales) {
  if (!nativeSource.includes(`/native/${locale}.json`))
    problems.push(`${locale}: native catalogue is not bundled`);
}
if (problems.length) {
  for (const problem of problems) console.error(`[i18n] ${problem}`);
  process.exit(1);
}
console.log(
  `[i18n] ${flattenCatalogue(read(join(directory, "en-US.json"))).size} source keys and native messages validated across ${locales.length} locales`,
);
