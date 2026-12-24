import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import yaml from "js-yaml";
import { bash } from "../../ci/development/bash.mjs";

const script = fileURLToPath(new URL("../../ci/build/reset-rust-cache.mjs", import.meta.url));
const ci = yaml.load(
  readFileSync(new URL("../../../.github/workflows/ci.yml", import.meta.url), "utf8"),
);

test("all native suites restore incremental data after dependencies and save it before post-job cleanup", () => {
  for (const id of ["rust", "rust-debugger", "macos-app-check", "windows-app-check"]) {
    const { steps } = ci.jobs[id];
    const deps = steps.findIndex((step) => step.uses?.startsWith("Swatinem/rust-cache@"));
    const enable = steps.findIndex((step) => step.run?.includes("CARGO_INCREMENTAL=1"));
    const restore = steps.findIndex((step) => step.uses?.startsWith("actions/cache/restore@"));
    const compile = steps.findIndex((step) => step.run?.includes("cargo test"));
    const save = steps.findIndex((step) => step.uses?.startsWith("actions/cache/save@"));
    assert(
      deps >= 0 && deps < enable && enable < restore && restore < compile && compile < save,
      id,
    );
    assert.equal(steps[deps].with["shared-key"], "ci-test");
    assert.equal(steps[restore].with.path, "src-tauri/target/debug/incremental");
    assert.equal(steps[save].with.path, steps[restore].with.path);
    assert.equal(steps[save].with.key, steps[restore].with.key);
    assert.match(steps[save].if, /cache-hit != 'true'/);
  }
});

test("incremental cache prefixes isolate incompatible builds while allowing a previous day's cache", (t) => {
  const root = mkdtempSync(join(tmpdir(), "tunnelde-cache-keys-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const step = ci.jobs.rust.steps.find((step) => step.id === "incremental-key");
  function key(overrides = {}) {
    const result = spawnSync(
      bash,
      [
        "-eo",
        "pipefail",
        "-c",
        `
      rustc() { echo "commit-hash: $COMPILER"; }
      date() { echo "$DAY"; }
      : > "$GITHUB_ENV"
      : > "$GITHUB_OUTPUT"
      ${step.run}
      cat "$GITHUB_ENV" "$GITHUB_OUTPUT"
    `,
      ],
      {
        encoding: "utf8",
        cwd: root,
        env: {
          ...process.env,
          ...ci.env,
          GITHUB_ENV: "env",
          GITHUB_OUTPUT: "output",
          RUNNER_OS: "Linux",
          RUNNER_ARCH: "X64",
          COMPILER: "rust-a",
          LOCK_HASH: "deps-a",
          DAY: "2026-12-18",
          ...overrides,
        },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const values = Object.fromEntries(
      result.stdout
        .trim()
        .split(/\r?\n/)
        .map((line) => line.split("=")),
    );
    assert.equal(values.CARGO_INCREMENTAL, "1");
    assert(values.prefix && values.day);
    return values;
  }
  const original = key();
  const tomorrow = key({ DAY: "2026-12-19" });
  assert.equal(original.prefix, tomorrow.prefix);
  assert.notEqual(original.day, tomorrow.day);
  for (const value of [
    { RUNNER_OS: "Windows" },
    { RUNNER_ARCH: "ARM64" },
    { COMPILER: "rust-b" },
    { LOCK_HASH: "deps-b" },
    { CI_RUST_SUITE: "cli" },
    { CI_RUST_SUITE: "debugger" },
    { CARGO_PROFILE_TEST_DEBUG: "1" },
  ])
    assert.notEqual(original.prefix, key(value).prefix);
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "tunnelde-cache-recovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = join(root, "workspace");
  const cargoHome = join(root, "cargo");
  const files = [
    "workspace/src-tauri/target/release/partial.rlib",
    "workspace/src-tauri/target/debug/incremental/tunnelde_lib/partial.o",
    "workspace/src-tauri/target/debug/deps/compiled.rlib",
    "workspace/other-rust-workspace/target/debug/partial.rlib",
    "workspace/src-tauri/src/main.rs",
    "workspace/other-rust-workspace/src/main.rs",
    "cargo/registry/src/partial.rs",
    "cargo/git/db/partial",
    "cargo/bin/cargo",
  ];
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), "preserve unless cache");
  }
  return {
    root,
    run: (workspaceName, env = {}, ...args) =>
      spawnSync(process.execPath, [script, workspaceName, ...args], {
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_ACTIONS: "true",
          RUNNER_ENVIRONMENT: "github-hosted",
          GITHUB_WORKSPACE: workspace,
          CARGO_HOME: cargoHome,
          ...env,
        },
      }),
  };
}

test("failed Rust restores discard incomplete cache but retain sources, tools and other workspaces", (t) => {
  for (const workspace of ["src-tauri"]) {
    const f = fixture(t);
    const result = f.run(workspace);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(f.root, "workspace", workspace, "target")), false);
    assert.equal(existsSync(join(f.root, "cargo/registry")), false);
    assert.equal(existsSync(join(f.root, "cargo/git")), false);
    for (const path of [
      "workspace/src-tauri/src/main.rs",
      "workspace/other-rust-workspace/src/main.rs",
      "cargo/bin/cargo",
      `workspace/${workspace === "src-tauri" ? "other-rust-workspace" : "src-tauri"}/target`,
    ])
      assert.equal(existsSync(join(f.root, path)), true, path);
    assert.equal(f.run(workspace).status, 0, "recovery is idempotent");
  }
});

test("an incomplete incremental restore preserves compiled dependencies and other profiles", (t) => {
  const f = fixture(t);
  const target = join(f.root, "workspace/src-tauri/target");
  assert.notEqual(f.run("src-tauri", {}, "unknown").status, 0);
  assert(existsSync(join(target, "debug/incremental")));
  assert.equal(f.run("src-tauri", {}, "incremental").status, 0);
  assert(!existsSync(join(target, "debug/incremental")));
  assert(existsSync(join(target, "debug/deps/compiled.rlib")));
  assert(existsSync(join(target, "release/partial.rlib")));
  assert(existsSync(join(f.root, "cargo/registry/src/partial.rs")));
});

test("cache recovery refuses local execution, self-hosted runners and unknown workspaces before deletion", (t) => {
  for (const [workspace, env] of [
    ["src-tauri", { GITHUB_ACTIONS: "false" }],
    ["src-tauri", { RUNNER_ENVIRONMENT: "self-hosted" }],
    ["src-tauri", { GITHUB_WORKSPACE: "" }],
    ["src-tauri", { GITHUB_WORKSPACE: "relative/path" }],
    ["../src-tauri", {}],
    ["other-rust-workspace", {}],
  ]) {
    const f = fixture(t);
    assert.notEqual(f.run(workspace, env).status, 0);
    assert.equal(existsSync(join(f.root, "workspace/src-tauri/target")), true);
    assert.equal(existsSync(join(f.root, "cargo/registry/src/partial.rs")), true);
  }
});
