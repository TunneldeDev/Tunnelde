import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { platformFilters, runTests, testExecutable } from "./run-platform-tests.mjs";

test("platform filters select real host behavior and leave portable contracts to Linux", () => {
  const mac = platformFilters("darwin");
  const windows = platformFilters("win32");
  const selected = (filters, name) => filters.some((filter) => name.includes(filter));
  for (const filters of [mac, windows]) {
    assert.equal(new Set(filters).size, filters.length);
    for (const name of [
      "platform::file_ops::tests::concurrent_commits_have_only_one_winner",
      "ssh::monitor::native::tests::samples_the_real_native_host_without_elevation",
      "storage::ownership::tests::live_owner_excludes_another_process_without_touching_the_pending_plan",
    ])
      assert(selected(filters, name), name);
    for (const name of [
      "debugger::tests::rejects_invalid_scene_parameters",
      "ssh::monitor::native::tests::missing_collectors_do_not_succeed_with_a_zero_filled_dashboard",
      "ssh::files::native_save::client::tests::canonical_hashes_and_remote_path_rules_do_not_depend_on_the_client_os",
      "update::atom::tests::selects_by_semver_and_channel_instead_of_publication_order",
      "vault::secure::tests::policy_rejects_out_of_range_custom_values",
    ])
      assert(!selected(filters, name), name);
  }
  const bundle = "update::macos::tests::signed_bundle_for_another_architecture_is_rejected";
  const guarded =
    "platform::guarded_file::tests::guarded_file_rejects_existing_writer_and_releases_without_deleting";
  assert(selected(mac, bundle) && !selected(windows, bundle));
  assert(selected(windows, guarded) && !selected(mac, guarded));
  assert.throws(() => platformFilters("linux"), /Unsupported/);
});

test("platform and CLI filters run together, while exact keyring cases stay isolated", () => {
  const calls = [];
  const spawn = (exe, args) => {
    calls.push(args);
    return { status: 0, stdout: "first: test\r\nsecond: test\r\n" };
  };
  const filters = ["first", "second"];
  assert.equal(runTests("library", "platform", filters, spawn), 0);
  assert.equal(runTests("cli", "cli", filters, spawn), 0);
  assert.equal(runTests("library", "ignored", filters, spawn), 0);
  const list = ["--list", "--format", "terse"];
  assert.deepEqual(calls, [
    [...list, ...filters],
    filters,
    [...list, "--exact", ...filters],
    [...filters, "--exact"],
    [...list, "--ignored", "--exact", ...filters],
    ["first", "--ignored", "--exact"],
    ["second", "--ignored", "--exact"],
  ]);
});

test("missing, unlistable and failing native tests block the suite", () => {
  const list = () => ({ status: 0, stdout: "files::rename: test\r\nother::write: benchmark\r\n" });
  assert.throws(() => runTests("lib", "platform", ["files::", "write"], list), /write/);
  assert.throws(() => runTests("lib", "platform", [], list), /filters/);
  assert.throws(
    () => runTests("cli", "cli", ["io"], () => ({ status: 1, stderr: "broken" })),
    /broken/,
  );
  assert.equal(
    runTests("lib", "platform", ["files::"], (_, args) =>
      args.includes("--list") ? list() : { status: 7 },
    ),
    7,
  );
});

test("selects library and CLI test executables from Cargo and rejects missing or ambiguous output", () => {
  const artifact = {
    reason: "compiler-artifact",
    profile: { test: true },
    target: { kind: ["rlib"], name: "tunnelde_lib" },
    executable: "/tmp/test binary",
  };
  const line = JSON.stringify(artifact);
  const cli = JSON.stringify({
    ...artifact,
    target: { kind: ["test"], name: "automation_cli" },
    executable: "/tmp/cli",
  });
  const output = `${JSON.stringify({ reason: "build-finished" })}\n${line}\n${cli}\n`;
  assert.equal(testExecutable(output, "tunnelde_lib"), artifact.executable);
  assert.equal(testExecutable(output, "automation_cli"), "/tmp/cli");
  assert.throws(() => testExecutable(line, "automation_cli"), /Expected one/);
  assert.throws(() => testExecutable(`${line}\n${line}`, "tunnelde_lib"), /Expected one/);
  assert.throws(
    () => testExecutable(JSON.stringify({ ...artifact, profile: { test: false } }), "tunnelde_lib"),
    /Expected one/,
  );
});

test("the runner stops after a failed group and forwards its exit code", (t) => {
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
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n").map(JSON.parse), [[first], [fail]]);
});
