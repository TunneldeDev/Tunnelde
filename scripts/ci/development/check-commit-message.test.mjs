import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { validateCommitMessage } from "./check-commit-message.mjs";

const script = fileURLToPath(new URL("./check-commit-message.mjs", import.meta.url));

test("commit-msg validation accepts Conventional Commit subjects after Git cleanup", () => {
  for (const [message, subject] of [
    ["fix(terminal): restore paste\n", "fix(terminal): restore paste"],
    [
      "# Please enter the commit message for your changes.\n\nfeat(api)!: replace transport\n\nBREAKING CHANGE: remove the old API.\n",
      "feat(api)!: replace transport",
    ],
    ["ci(deps): update workflow actions\r\n\r\nBody\r\n", "ci(deps): update workflow actions"],
  ])
    assert.equal(validateCommitMessage(message), subject);
});

test("commit-msg validation rejects invalid and merge subjects", () => {
  for (const message of [
    "Merge branch 'dev' into codex/feature\n",
    "Update stuff\n",
    "fix: \n",
    "# comment only\n",
    "fixup! fix(terminal): restore paste\n",
  ])
    assert.throws(() => validateCommitMessage(message), /Conventional Commit title/);
});

test("commit-msg CLI validates message files and reports invalid subjects", () => {
  const directory = mkdtempSync(join(tmpdir(), "tunnelde-commit-msg-"));
  try {
    const valid = join(directory, "valid");
    writeFileSync(valid, "fix(forwarding): restore host detail page spacing\n");
    assert.equal(spawnSync(process.execPath, [script, valid], { encoding: "utf8" }).status, 0);

    const invalid = join(directory, "invalid");
    writeFileSync(invalid, "Merge branch 'dev' into codex/forwarding-page-spacing\n");
    const result = spawnSync(process.execPath, [script, invalid], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /\[commit-msg\] Use a Conventional Commit title/);

    const missing = spawnSync(process.execPath, [script], { encoding: "utf8" });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Pass the commit message file path/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
