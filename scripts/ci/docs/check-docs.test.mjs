import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./check-docs.mjs", import.meta.url));

test("documentation paths match in both directions and report either missing locale", (t) => {
  const root = mkdtempSync(join(tmpdir(), "docs-locales-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const locale of ["en-us", "zh-cn"]) {
    mkdirSync(join(root, "docs", locale, "nested"), { recursive: true });
    writeFileSync(join(root, "docs", locale, "nested", "paired.md"), "# Paired\n");
  }
  const run = () => spawnSync(process.execPath, [script, "--root", root], { encoding: "utf8" });
  assert.equal(run().status, 0);
  writeFileSync(join(root, "docs/en-us/english.md"), "# English\n");
  writeFileSync(join(root, "docs/zh-cn/chinese.md"), "# Chinese\n");
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /docs\/zh-cn\/english.md: missing translation path/);
  assert.match(result.stderr, /docs\/en-us\/chinese.md: missing translation path/);
});
