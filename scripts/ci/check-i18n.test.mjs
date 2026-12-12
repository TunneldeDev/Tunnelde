import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogueProblems } from "./i18n-catalogues.mjs";
import { loadGroups } from "../contracts/preferences/schema.mjs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = {
  greeting: "Hello {{name}}",
  files_one: "{{count}} file",
  files_other: "{{count}} files",
};
const russian = {
  greeting: "Привет, {{name}}",
  files_one: "{{count}} файл",
  files_other: "{{count}} файла",
  files_few: "{{count}} файла",
  files_many: "{{count}} файлов",
};

test("validates nonempty keys, interpolation and locale-specific plural forms", () => {
  assert.deepEqual(catalogueProblems(source, russian, "ru-RU"), []);
  for (const value of ["", "  ", null, 2, [], {}]) {
    assert.match(
      catalogueProblems(source, { ...russian, greeting: value }, "ru-RU").join(),
      /nonempty/,
    );
  }
  assert.match(
    catalogueProblems(source, { ...russian, extra: "unexpected" }, "ru-RU").join(),
    /unexpected/,
  );
  const missing = { ...russian };
  delete missing.greeting;
  assert.match(catalogueProblems(source, missing, "ru-RU").join(), /greeting is missing/);
  delete missing.files_few;
  assert.match(catalogueProblems(source, missing, "ru-RU").join(), /files_few is missing/);
  for (const greeting of [
    "Привет {{user}}",
    "Привет",
    "Привет {{name}} {{extra}}",
    "{{name}} {{oops",
  ]) {
    assert.match(
      catalogueProblems(source, { ...russian, greeting }, "ru-RU").join(),
      /interpolation/,
    );
  }
  assert.match(
    catalogueProblems(source, { ...russian, files_many: "{{number}} файлов" }, "ru-RU").join(),
    /interpolation/,
  );
  assert.match(catalogueProblems(source, source, "de-DE").join(), /English copy/);
  const mostlyEnglish = Object.fromEntries(
    Array.from({ length: 30 }, (_, index) => [
      String(index),
      `This message needs translation ${index}`,
    ]),
  );
  assert.match(
    catalogueProblems(
      mostlyEnglish,
      { ...mostlyEnglish, 0: "Diese Nachricht braucht eine Übersetzung" },
      "de-DE",
    ).join(),
    /English copy/,
  );
  assert.deepEqual(
    catalogueProblems({ Cancel: "Cancel" }, { Cancel: "取消" }, "zh-CN", { native: true }),
    [],
  );
});

test("public language schema expands the shared application registry", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const registry = JSON.parse(
    readFileSync(new URL("../../src/i18n/locales.json", import.meta.url), "utf8"),
  );
  const groups = await loadGroups(root);
  assert.deepEqual(groups.find((group) => group.name === "general").schema.properties.language, {
    type: "string",
    enum: ["system", ...Object.keys(registry).sort()],
  });
  assert.equal(Object.keys(registry).length, 10);
});
