import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const repo = process.cwd();
const checker = await readFile(join(repo, "scripts/ci/repository/check-tree.sh"), "utf8");

async function runTreeCheck(paths, untrackedPaths = []) {
  const root = await mkdtemp(join(tmpdir(), "tunnelde-tree-check-"));
  try {
    await mkdir(join(root, "scripts/ci/repository"), { recursive: true });
    await mkdir(join(root, "scripts/ci/dependencies"), { recursive: true });
    await writeFile(join(root, "scripts/ci/repository/check-tree.sh"), checker);
    await writeFile(
      join(root, "scripts/ci/dependencies/check-russh-vendor.mjs"),
      "process.exit(0);\n",
    );
    await writeFile(join(root, ".gitignore"), ".tmp/\n");
    for (const path of [...paths, ...untrackedPaths]) {
      const target = join(root, path);
      await mkdir(join(target, ".."), { recursive: true });
      await writeFile(target, "fixture\n");
    }
    const init = spawnSync("git", ["init", "--quiet", root], { encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    const add = spawnSync("git", ["add", "--force", "--", ".gitignore", ...paths], {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(add.status, 0, add.stderr);
    return spawnSync("bash", ["scripts/ci/repository/check-tree.sh"], {
      cwd: root,
      encoding: "utf8",
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("repository hygiene permits durable files and untracked scratch files", async () => {
  const allowed = await runTreeCheck(
    ["docs/en-us/guide/example.md"],
    [".tmp/plugin-frontend-ecosystem-plan.md", "packages/example/.tmp/checkpoint.json"],
  );
  assert.equal(allowed.status, 0, allowed.stdout + allowed.stderr);
  assert.match(allowed.stdout, /repository tree is clean/);
});

test("repository hygiene rejects every tracked .tmp artifact", async () => {
  for (const path of [
    ".tmp/plugin-frontend-ecosystem-plan.md",
    ".tmp/unrelated-local-artifact.log",
    ".tmp/临时计划.md",
    ".tmp/plan with spaces.md",
    ".tmp/plan\nnotes.md",
    "packages/example/.tmp/checkpoint.json",
    "packages/示例/.tmp/checkpoint.json",
    ".tmp",
    "packages/example/.tmp",
  ]) {
    const rejected = await runTreeCheck([path]);
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    assert.ok(rejected.stdout.includes(`::error file=${path}::tracked local artifact`));
  }
});
