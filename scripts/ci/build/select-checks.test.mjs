import assert from "node:assert/strict";
import test from "node:test";
import { changedPaths, selectChecks } from "./select-checks.mjs";

const none = { web: false, native: false, platform: false, node_cache: false, rust_cache: false };
const web = { ...none, web: true };
const native = { ...none, native: true };
const both = { ...web, native: true };
const full = { ...both, platform: true };

test("development PRs run only the applicable Linux suites", () => {
  const pr = (...paths) => selectChecks("pull_request", "dev", paths);
  for (const path of [
    "src/components/Bar.tsx",
    "src/features/quickAccess/Palette.tsx",
    "src/styles/theme.css",
    "tests/features/rdp/Window.test.tsx",
    "docs/en-us/development/release/releases.md",
    "scripts/qa/macos-upgrade/driver.m",
    "scripts/release/publishing/macos-signing.mjs",
  ])
    assert.deepEqual(pr(path), web, path);
  for (const path of [
    "src-tauri/src/lib.rs",
    "src-tauri/src/update/macos.rs",
    "src-tauri/windows.manifest",
    "src-tauri/src/platform/panel_windows/actions/hosts/tests.rs",
    "src-tauri/src/platform/window/appearance.rs",
    "src-tauri/src/services/settings/preferences/tests.rs",
  ])
    assert.deepEqual(pr(path), native, path);
  for (const path of [
    "src-tauri/src/plugins/contracts/core-v1.json",
    "src-tauri/tauri.conf.json",
    "src/app/plugins/pluginWorkspaceBridge.ts",
    "src/i18n/locales.json",
    "src/i18n/native/zh-CN.json",
    "src/store/workspace/hydrate.ts",
    "src/lib/api/types.ts",
    "tests/fixtures/local-api/candidate-v1.json",
    "tests/app/plugins/pluginEditorContract.test.ts",
    "scripts/ci/build/run-platform-tests.mjs",
    ".github/workflows/ci.yml",
    "pnpm-lock.yaml",
    "unknown/new-input",
  ])
    assert.deepEqual(pr(path), both, path);
  assert.deepEqual(pr("src/App.tsx", "src-tauri/src/lib.rs"), both);
  assert.deepEqual(pr("src/App.tsx", "unknown/file"), both);
  assert.deepEqual(pr(), both);
});

test("shared native modules and their nested files select both Linux suites", () => {
  const pr = (...paths) => selectChecks("pull_request", "dev", paths);
  for (const directory of [
    "src-tauri/src/platform/locale",
    "src-tauri/src/platform/panel_windows/actions/settings",
    "src-tauri/src/platform/tray",
    "src-tauri/src/services/settings/preferences/mapping",
    "src-tauri/src/settings_profiles",
  ]) {
    assert.deepEqual(pr(`${directory}/mod.rs`), both, directory);
    assert.deepEqual(pr(`${directory}/new_module/nested.rs`), both, directory);
    assert.deepEqual(pr(`${directory}_internal/mod.rs`), native, directory);
  }
});

test("native build manifests and brand assets shared with Web select both Linux suites", () => {
  const pr = (...paths) => selectChecks("pull_request", "dev", paths);
  for (const path of [
    "src-tauri/Cargo.lock",
    "src-tauri/Cargo.toml",
    "src-tauri/tauri.conf.json",
    "src-tauri/tauri.linux.conf.json",
    "assets/brand/mark-256.png",
    "assets/brand/future/tray.png",
  ])
    assert.deepEqual(pr(path), both, path);
});

test("release PRs, Beta calls and manual runs include Windows and macOS cross-compilation", () => {
  for (const paths of [[], ["README.md"], ["src-tauri/src/lib.rs"]]) {
    assert.deepEqual(selectChecks("pull_request", "main", paths), full);
    assert.deepEqual(selectChecks("workflow_dispatch", "", paths), full);
    assert.deepEqual(selectChecks("workflow_call", "", paths), full);
  }
});

test("dev pushes refresh only changed Linux cache inputs", () => {
  const push = (...paths) => selectChecks("push", "", paths);
  assert.deepEqual(push("src/App.tsx", "src-tauri/src/lib.rs", "docs/readme.md"), none);
  for (const path of ["pnpm-lock.yaml", ".github/actions/setup-node/action.yml"])
    assert.deepEqual(push(path), { ...none, node_cache: true });
  for (const path of [
    "src-tauri/Cargo.toml",
    "src-tauri/Cargo.lock",
    "src-tauri/vendor/russh/src/lib.rs",
    ".github/actions/setup-rust/action.yml",
    ".cargo/config.toml",
    "rust-toolchain.toml",
  ])
    assert.deepEqual(push(path), { ...none, rust_cache: true });
  assert.deepEqual(push("pnpm-lock.yaml", "src-tauri/Cargo.lock"), {
    ...none,
    node_cache: true,
    rust_cache: true,
  });
});

test("diffs are bound to the checkout, preserve both sides of renames and cover multi-commit pushes", () => {
  const source = "a".repeat(40);
  const base = "b".repeat(40);
  const before = "c".repeat(40);
  const env = {
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_BASE_REF: "dev",
    BASE_SHA: base,
    SOURCE_SHA: source,
  };
  const calls = [];
  const git = (...args) => {
    calls.push(args);
    if (args[0] === "rev-parse") return args[1] === "HEAD" ? source : base;
    return "src-tauri/Cargo.lock\0src/file\nname.ts\0";
  };
  assert.deepEqual(changedPaths(env, git), ["src-tauri/Cargo.lock", "src/file\nname.ts"]);
  assert.deepEqual(calls.at(-1), ["diff", "--name-only", "--no-renames", "-z", base, source, "--"]);
  assert.deepEqual(changedPaths({ ...env, BASE_SHA: before }, git), []);
  assert.throws(() => changedPaths({ ...env, SOURCE_SHA: base }, git), /checkout/);
  assert.throws(() => changedPaths({ ...env, BASE_SHA: "" }, git), /comparison/);
  assert(!calls.some(([op]) => op === "fetch"));
  changedPaths({ ...env, GITHUB_EVENT_NAME: "push", BEFORE: before }, git);
  assert.deepEqual(calls.at(-2), ["fetch", "--no-tags", "--depth=1", "origin", before]);
  assert.deepEqual(calls.at(-1).slice(-3), [before, source, "--"]);
  assert.deepEqual(changedPaths({ ...env, GITHUB_BASE_REF: "main" }, git), []);
  assert.deepEqual(calls.at(-1), ["rev-parse", "HEAD"]);
});
