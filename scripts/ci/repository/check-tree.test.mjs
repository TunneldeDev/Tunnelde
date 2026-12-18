import assert from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { bash } from "../development/bash.mjs";

const run = promisify(execFile);
const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const checkTree = resolve(repository, "scripts/ci/repository/check-tree.sh");

async function fixture() {
  const root = await mkdtemp(resolve(tmpdir(), "tunnelde-tree-"));
  await cp(resolve(repository, "src-tauri/vendor/russh"), resolve(root, "src-tauri/vendor/russh"), {
    recursive: true,
  });
  await run("git", ["init", "--quiet", root]);
  await run("git", ["-C", root, "config", "user.email", "test@example.invalid"]);
  await run("git", ["-C", root, "config", "user.name", "Tree test"]);
  return root;
}

async function check(root) {
  try {
    return await run(bash, [checkTree], {
      cwd: root,
      env: { ...process.env, TUNNELDE_CHECK_TREE_ROOT: root },
    });
  } catch (error) {
    return error;
  }
}

async function track(root, path) {
  await run("git", ["-C", root, "add", path]);
  await run("git", ["-C", root, "commit", "--quiet", "-m", "fixture"]);
}

test("allows a tracked placeholder environment template", async () => {
  const root = await fixture();
  try {
    await writeFile(resolve(root, ".env.example"), "EXAMPLE_ENABLED=true\n");
    await track(root, ".env.example");
    const result = await check(root);
    assert.equal(result.code, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects tracked environment files and private keys in templates", async () => {
  const root = await fixture();
  try {
    await writeFile(resolve(root, ".env"), "EXAMPLE_ENABLED=true\n");
    await track(root, ".env");
    const environmentResult = await check(root);
    assert.equal(environmentResult.code, 1);

    await run("git", ["-C", root, "rm", "--quiet", ".env"]);
    await writeFile(
      resolve(root, ".env.example"),
      ["PRIVATE_KEY='-----BEGIN ", "PRIVATE KEY-----'\n"].join(""),
    );
    await track(root, ".env.example");
    const keyResult = await check(root);
    assert.equal(keyResult.code, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
