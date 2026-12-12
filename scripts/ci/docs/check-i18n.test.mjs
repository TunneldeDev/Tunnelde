import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogueProblems } from "./i18n-catalogues.mjs";
import { loadGroups } from "../../contracts/preferences/schema.mjs";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const registry = JSON.parse(
    readFileSync(new URL("../../../src/i18n/locales.json", import.meta.url), "utf8"),
  );
  const groups = await loadGroups(root);
  assert.deepEqual(groups.find((group) => group.name === "general").schema.properties.language, {
    type: "string",
    enum: ["system", ...Object.keys(registry).sort()],
  });
  assert.equal(Object.keys(registry).length, 10);
});

test("grouped translation gate resolves the repository from its script and rejects catalogue drift", (context) => {
  const root = mkdtempSync(join(tmpdir(), "tunnelde-i18n-gate-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts/ci/docs"), { recursive: true });
  mkdirSync(join(root, "src/i18n/native"), { recursive: true });
  mkdirSync(join(root, "src-tauri/src/platform/locale"), { recursive: true });
  const script = join(root, "scripts/ci/docs/check-i18n.mjs");
  copyFileSync(new URL("./check-i18n.mjs", import.meta.url), script);
  copyFileSync(
    new URL("./i18n-catalogues.mjs", import.meta.url),
    join(root, "scripts/ci/docs/i18n-catalogues.mjs"),
  );
  writeFileSync(
    join(root, "src/i18n/locales.json"),
    JSON.stringify({
      "en-US": { name: "English", language: "en" },
      "zh-CN": { name: "简体中文", language: "zh" },
    }),
  );
  for (const [locale, text] of [
    ["en-US", "Hello"],
    ["zh-CN", "你好"],
  ]) {
    writeFileSync(join(root, `src/i18n/${locale}.json`), JSON.stringify({ shared: { key: text } }));
    writeFileSync(join(root, `src/i18n/native/${locale}.json`), JSON.stringify({ Hello: text }));
  }
  writeFileSync(
    join(root, "src-tauri/src/platform/locale/messages.rs"),
    '"/native/en-US.json"; "/native/zh-CN.json";',
  );
  const run = () => spawnSync(process.execPath, [script], { cwd: tmpdir(), encoding: "utf8" });
  const passing = run();
  assert.equal(passing.status, 0, passing.stderr);
  writeFileSync(join(root, "src/i18n/zh-CN.json"), "{}");
  const failing = run();
  assert.equal(failing.status, 1);
  assert.match(failing.stderr, /zh-CN: shared.key is missing/);
});
