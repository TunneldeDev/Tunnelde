import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { discoverNodeTests, nodeTestSelected, recursiveNodeRunner } from "./node-tests.mjs";

const runner = fileURLToPath(new URL("./run-node-tests.mjs", import.meta.url));

function fixture(context) {
  const root = mkdtempSync(join(tmpdir(), "tunnelde-node-tests-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts/ci/docs/nested"), { recursive: true });
  mkdirSync(join(root, "scripts/qa"), { recursive: true });
  writeFileSync(
    join(root, "scripts/ci/docs/nested/pass.test.mjs"),
    'import test from "node:test"; test("nested passing case", () => {});\n',
  );
  writeFileSync(
    join(root, "scripts/qa/panel.test.mjs"),
    'import test from "node:test"; test("QA passing case", () => {});\n',
  );
  writeFileSync(join(root, "scripts/ci/docs/helper.mjs"), 'throw new Error("helper");\n');
  return root;
}

test("recursive discovery and evidence selection share deterministic nested test membership", (context) => {
  const root = fixture(context);
  symlinkSync(join(root, "scripts/qa"), join(root, "scripts/ci/linked"), "dir");
  const discover = (targets) => discoverNodeTests(root, targets);
  const command = `${recursiveNodeRunner} scripts/ci scripts/qa`;
  const expected = ["scripts/ci/docs/nested/pass.test.mjs", "scripts/qa/panel.test.mjs"];
  assert.deepEqual(discover(["scripts/qa", "scripts/ci", "scripts/qa"]), expected);
  for (const path of expected) assert.equal(nodeTestSelected(command, path, discover), true);
  for (const path of [
    "scripts/ci/docs/helper.mjs",
    "scripts/ci/missing.test.mjs",
    "tests/outside.test.mjs",
  ])
    assert.equal(nodeTestSelected(command, path, discover), false);
  assert.equal(nodeTestSelected(`${recursiveNodeRunner} ../outside`, expected[0], discover), false);
});

test("a nested failing Node test propagates through the actual CI runner", (context) => {
  const root = fixture(context);
  const run = () =>
    spawnSync(process.execPath, [runner, "scripts/ci", "scripts/qa"], {
      cwd: root,
      encoding: "utf8",
    });
  const passing = run();
  assert.equal(passing.status, 0, passing.stdout + passing.stderr);
  assert.match(passing.stdout, /nested passing case/);
  assert.match(passing.stdout, /QA passing case/);
  writeFileSync(
    join(root, "scripts/ci/docs/nested/fail.test.mjs"),
    'import test from "node:test"; test("nested failure reached", () => { throw new Error("regression marker"); });\n',
  );
  const failing = run();
  assert.equal(failing.status, 1, failing.stdout + failing.stderr);
  assert.match(failing.stdout + failing.stderr, /regression marker/);
});

test("the recursive runner rejects an empty test selection", (context) => {
  const root = fixture(context);
  mkdirSync(join(root, "empty"));
  const result = spawnSync(process.execPath, [runner, "empty"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No Node tests found/);
});
