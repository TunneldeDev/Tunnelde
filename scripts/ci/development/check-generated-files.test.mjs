import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatedFileFailures, ignoredGeneratedFiles } from "./check-generated-files.mjs";

test("accepts ignored, untracked generated files with the standard suffix", () => {
  assert.deepEqual(
    generatedFileFailures(["src/example.gen.ts"], new Set(), new Set(["src/example.gen.ts"])),
    [],
  );
});

test("rejects generated files with inconsistent names or Git tracking", () => {
  assert.deepEqual(
    generatedFileFailures(
      ["src/example.ts", "src/other.gen.ts"],
      new Set(["src/other.gen.ts"]),
      new Set(),
    ),
    [
      "src/example.ts: generated file must use the .gen.<suffix> name",
      "src/example.ts: generated file is not ignored by Git",
      "src/other.gen.ts: generated file is tracked by Git",
      "src/other.gen.ts: generated file is not ignored by Git",
    ],
  );
});

test("batch ignore lookup handles tracked files and NUL-delimited special paths", (t) => {
  const root = mkdtempSync(join(tmpdir(), "generated-ignore-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "--quiet", root]);
  writeFileSync(join(root, ".gitignore"), "*.gen.ts\n");
  const paths = ["tracked.gen.ts", "space name.gen.ts", "line\nbreak.gen.ts", "plain.ts"];
  // Git accepts paths on stdin even when the filesystem disallows a newline in the name.
  writeFileSync(join(root, "tracked.gen.ts"), "");
  execFileSync("git", ["add", "--force", "tracked.gen.ts"], { cwd: root });
  assert.deepEqual(ignoredGeneratedFiles(root, paths), new Set(paths.slice(0, 3)));
  assert.deepEqual(ignoredGeneratedFiles(root, ["plain.ts"]), new Set());
  assert.deepEqual(ignoredGeneratedFiles(root, []), new Set());
});

test("batch ignore lookup reports Git failures instead of accepting them as unignored files", (t) => {
  const root = mkdtempSync(join(tmpdir(), "generated-no-git-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // Stop Git from discovering a parent repository when the temp directory is inside one.
  writeFileSync(join(root, ".git"), "gitdir: missing\n");
  // A child that exits before consuming stdin can report EPIPE instead of its exit status.
  for (const paths of [["example.gen.ts"], Array(16_384).fill("example.gen.ts")]) {
    assert.throws(
      () => ignoredGeneratedFiles(root, paths),
      (error) => {
        assert.match(error.message, /^git check-ignore failed:/);
        assert.ok(error.cause instanceof Error);
        return true;
      },
    );
  }
});
