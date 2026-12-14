import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { libraryTestExecutable } from "./run-platform-tests.mjs";

test("selects the library test executable from Cargo messages and rejects missing or ambiguous output", () => {
  const artifact = {
    reason: "compiler-artifact",
    profile: { test: true },
    target: { kind: ["rlib"], name: "tunnelde_lib" },
    executable: "/tmp/test binary",
  };
  const line = JSON.stringify(artifact);
  assert.equal(
    libraryTestExecutable(`${JSON.stringify({ reason: "build-finished" })}\n${line}\n`),
    artifact.executable,
  );
  assert.throws(() => libraryTestExecutable(""), /Expected one/);
  assert.throws(() => libraryTestExecutable(`${line}\n${line}`), /Expected one/);
  assert.throws(
    () => libraryTestExecutable(JSON.stringify({ ...artifact, profile: { test: false } })),
    /Expected one/,
  );
});

test("platform runner preserves filters, ignored flags and stops after a failed group", (t) => {
  const root = mkdtempSync(join(tmpdir(), "platform-tests-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const executable = join(root, "fixture");
  const log = join(root, "calls");
  writeFileSync(
    executable,
    `#!${process.execPath}\nrequire('node:fs').appendFileSync(process.env.TEST_CALLS, JSON.stringify(process.argv.slice(2)) + '\\n'); process.exit(process.argv[2] === 'fail' ? 7 : 0);\n`,
  );
  chmodSync(executable, 0o755);
  const messages = join(root, "cargo.json");
  writeFileSync(
    messages,
    JSON.stringify({
      reason: "compiler-artifact",
      profile: { test: true },
      target: { kind: ["rlib"], name: "tunnelde_lib" },
      executable,
    }),
  );
  const run = (mode, ...filters) =>
    spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./run-platform-tests.mjs", import.meta.url)),
        mode,
        messages,
        ...filters,
      ],
      { env: { ...process.env, TEST_CALLS: log } },
    );
  assert.equal(run("run", "first", "fail", "unreachable").status, 7);
  assert.equal(run("ignored", "exact-test").status, 0);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n").map(JSON.parse), [
    ["first"],
    ["fail"],
    ["exact-test", "--ignored", "--exact"],
  ]);
});
