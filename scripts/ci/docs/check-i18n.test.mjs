import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("grouped translation gate resolves the repository from its script and rejects catalogue drift", (context) => {
  const root = mkdtempSync(join(tmpdir(), "tunnelde-i18n-gate-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts/ci/docs"), { recursive: true });
  mkdirSync(join(root, "src/i18n"), { recursive: true });
  const script = join(root, "scripts/ci/docs/check-i18n.mjs");
  copyFileSync(new URL("./check-i18n.mjs", import.meta.url), script);
  for (const locale of ["en-US", "zh-CN"])
    writeFileSync(join(root, `src/i18n/${locale}.json`), '{"shared":{"key":"value"}}');
  const run = () => spawnSync(process.execPath, [script], { cwd: tmpdir(), encoding: "utf8" });
  const passing = run();
  assert.equal(passing.status, 0, passing.stderr);
  writeFileSync(join(root, "src/i18n/zh-CN.json"), "{}");
  const failing = run();
  assert.equal(failing.status, 1);
  assert.match(failing.stderr, /shared.key is missing from zh-CN/);
});
