import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const repo = process.cwd();
const checker = await readFile(join(repo, "scripts/ci/repository/check-tree.sh"), "utf8");

async function runTreeCheck(paths) {
  const root = await mkdtemp(join(tmpdir(), "tunnelde-tree-check-"));
  try {
    await mkdir(join(root, "scripts/ci/repository"), { recursive: true });
    await mkdir(join(root, "scripts/ci/dependencies"), { recursive: true });
    await writeFile(join(root, "scripts/ci/repository/check-tree.sh"), checker);
    await writeFile(join(root, "scripts/ci/dependencies/check-russh-vendor.mjs"), "process.exit(0);\n");
    for (const path of paths) {
      const target = join(root, path);
      await mkdir(join(target, ".."), { recursive: true });
      await writeFile(target, "fixture\n");
    }
    const init = spawnSync("git", ["init", "--quiet", root], { encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    const add = spawnSync("git", ["add", "--all"], { cwd: root, encoding: "utf8" });
    assert.equal(add.status, 0, add.stderr);
    return spawnSync("bash", ["scripts/ci/repository/check-tree.sh"], { cwd: root, encoding: "utf8" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("repository hygiene allows only the requested tracked ecosystem plan under .tmp", async () => {
  const allowed = await runTreeCheck([".tmp/plugin-frontend-ecosystem-plan.md"]);
  assert.equal(allowed.status, 0, allowed.stdout + allowed.stderr);

  const rejected = await runTreeCheck([
    ".tmp/plugin-frontend-ecosystem-plan.md",
    ".tmp/unrelated-local-artifact.log",
  ]);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stdout, /\.tmp\/unrelated-local-artifact\.log::tracked local artifact/);
});
