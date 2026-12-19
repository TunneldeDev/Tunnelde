import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { libraryTestExecutable, platformFilters } from "./run-platform-tests.mjs";

test("platform suites cover shared tests and the matching native file operations", () => {
  const mac = platformFilters("darwin");
  const windows = platformFilters("win32");
  for (const filters of [mac, windows]) {
    assert.equal(new Set(filters).size, filters.length);
    for (const group of ["vault::", "ssh::session", "services::credentials::", "interrupted_move"])
      assert(filters.includes(group));
  }
  assert(mac.includes("update::") && mac.includes("backup_cleanup_preserves"));
  assert(windows.includes("guarded_backup") && windows.includes("platform::guarded_file"));
  assert(!mac.includes("platform::guarded_file") && !windows.includes("transfer_artifact_"));
  assert.throws(() => platformFilters("linux"), /Unsupported/);
});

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
  const log = join(root, "calls");
  // Use Node as the executable and scripts as filters so Windows can spawn it directly.
  function filter(name, status = 0) {
    const path = join(root, `${name}.cjs`);
    writeFileSync(
      path,
      `require('node:fs').appendFileSync(process.env.TEST_CALLS, JSON.stringify(process.argv.slice(1)) + '\\n');
       process.exitCode = ${status};`,
    );
    return path;
  }
  const first = filter("first");
  const fail = filter("fail", 7);
  const exact = filter("exact-test");
  const messages = join(root, "cargo.json");
  writeFileSync(
    messages,
    JSON.stringify({
      reason: "compiler-artifact",
      profile: { test: true },
      target: { kind: ["rlib"], name: "tunnelde_lib" },
      executable: process.execPath,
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
  assert.equal(run("run", first, fail, filter("unreachable")).status, 7);
  assert.equal(run("ignored", exact).status, 0);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n").map(JSON.parse), [
    [first],
    [fail],
    [exact, "--ignored", "--exact"],
  ]);
});
