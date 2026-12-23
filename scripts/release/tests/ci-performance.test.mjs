import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import test from "node:test";
import yaml from "js-yaml";
import { releasePlatforms } from "../publishing/platforms.mjs";
import { bash } from "../../ci/development/bash.mjs";

const workflow = (name) =>
  yaml.load(
    readFileSync(new URL(`../../../.github/workflows/${name}.yml`, import.meta.url), "utf8"),
  );

test("frontend shards and Linux debugger checks can run independently", () => {
  const { jobs } = workflow("ci");
  const web = jobs["web-tests"];
  assert.deepEqual(web.strategy.matrix.shard, ["1/2", "2/2"]);
  assert.equal(web.strategy["fail-fast"], false);
  assert(web.steps.some((step) => step.run?.includes("--shard=${{ matrix.shard }}")));
  assert(
    jobs["rust-debugger"].steps.some((step) =>
      step.run?.includes("--features debugger --lib debugger::"),
    ),
  );
});

test("desktop PR selection covers native inputs without rebuilding for frontend-only edits", () => {
  const { changes } = workflow("ci").jobs;
  const filter = changes.steps.find((step) => step.id === "filter");
  const rules = yaml.load(filter.with.filters);
  assert.equal(
    changes.outputs.platform,
    "${{ github.event_name != 'pull_request' && 'true' || steps.filter.outputs.platform }}",
  );
  const selects = (group, path) => rules[group].some((pattern) => matchesGlob(path, pattern));
  for (const path of [
    "src-tauri/src/lib.rs",
    "src-tauri/Cargo.lock",
    "assets/brand/trayTemplate@2x.png",
    "src/i18n/locales.json",
    "src/i18n/native/zh-CN.json",
    "tests/fixtures/local-api/candidate-v1.json",
    "scripts/ci/build/run-platform-tests.mjs",
    "scripts/release/publishing/macos-signing.mjs",
    "scripts/release/tests/macos-signing-fixture.py",
    ".github/actions/setup-rust/action.yml",
    ".github/workflows/ci.yml",
  ]) {
    assert(selects("native", path), path);
    assert(selects("platform", path), path);
  }
  for (const path of [
    "src/app/App.tsx",
    "src/styles/theme.css",
    "pnpm-lock.yaml",
    "scripts/ci/docs/check-docs.mjs",
  ]) {
    assert(selects("web", path) && selects("native", path), path);
    assert(!selects("platform", path), path);
  }
});

test("each desktop host shares one library build and only repeats native CLI scenarios", () => {
  const { jobs } = workflow("ci");
  for (const job of [jobs["macos-app-check"], jobs["windows-app-check"]]) {
    assert.equal(job.strategy?.matrix, undefined);
    const required = (command, condition) => {
      const step = job.steps.find((candidate) => candidate.run?.includes(command));
      assert(step, command);
      assert.equal(step.if, condition, command);
      assert(!step["continue-on-error"], command);
      return step.run;
    };
    required("--features debugger --lib --no-run");
    required("run-platform-tests.mjs platform");
    required("immutable_bindings_survive_restart_and_cleanup_preserves_other_services");
    required(
      "application_credentials_are_isolated_and_survive_process_reconstruction",
      "runner.os == 'Windows'",
    );
    required("macos-signing-fixture.py", "runner.os == 'macOS'");
    assert(!job.steps.some((step) => step.run?.includes("--lib debugger::")));
    required("--test automation_cli --no-run");
    const cli = required("run-platform-tests.mjs cli");
    assert(
      cli.includes(
        "installed_and_console_forward_commands_preserve_parameters_pages_and_host_errors",
      ),
    );
    assert(cli.includes("fixture_waits_for_a_delayed_request_on_an_initially_nonblocking_socket"));
  }
});

test("macOS release and measurement jobs retain both explicit targets on the current runner", () => {
  assert.equal(workflow("ci").jobs["macos-app-check"]["runs-on"], "macos-latest");
  assert.equal(workflow("build-performance").jobs.measure["runs-on"], "macos-latest");
  const mac = releasePlatforms().filter((entry) => entry.name.startsWith("macos-"));
  assert.deepEqual(mac.map((entry) => entry.target).sort(), [
    "aarch64-apple-darwin",
    "x86_64-apple-darwin",
  ]);
  for (const entry of mac) {
    assert.equal(entry.platform, "macos-latest");
    assert.equal(entry.args, "--target " + entry.target);
  }
});

test("required summaries only skip drafts and explicitly unselected checks", () => {
  const { jobs } = workflow("ci");
  for (const [group, primary, secondary] of [
    ["web", "web", "web-tests"],
    ["rust", "rust", "rust-debugger"],
    ["macos", "macos-app-check"],
    ["windows", "windows-app-check"],
  ]) {
    const summary = jobs["required-" + group];
    assert.equal(summary.if, "always()");
    for (const id of ["draft-check", "changes", primary, secondary].filter(Boolean))
      assert(summary.needs.includes(id));
    const [step] = summary.steps;
    assert.equal(step.env.RUN_CHECKS, "${{ needs.draft-check.outputs.run_checks }}");
    assert.equal(step.env.CHANGES, "${{ needs.changes.result }}");
    const output = { web: "web", rust: "native", macos: "platform", windows: "platform" }[group];
    assert.equal(step.env.SELECTED, "${{ needs.changes.outputs." + output + " }}");
    assert.equal(step.env.RESULT, "${{ needs." + primary + ".result }}");
    if (secondary) assert.equal(step.env.SECONDARY, "${{ needs." + secondary + ".result }}");
    const check = (expected, overrides = {}) => {
      const run = spawnSync(bash, ["-ec", step.run], {
        env: {
          ...process.env,
          RUN_CHECKS: "true",
          CHANGES: "success",
          SELECTED: "true",
          RESULT: "success",
          SECONDARY: "success",
          ...overrides,
        },
      });
      assert.equal(run.status, expected, group + " " + JSON.stringify(overrides));
    };
    check(0);
    check(0, { RUN_CHECKS: "false", CHANGES: "skipped", SELECTED: "", RESULT: "skipped" });
    check(0, { SELECTED: "false", RESULT: "skipped", SECONDARY: "skipped" });
    check(1, { RUN_CHECKS: "" });
    check(1, { CHANGES: "failure", SELECTED: "false" });
    check(1, { SELECTED: "" });
    for (const result of ["failure", "cancelled", "skipped"]) {
      check(1, { RESULT: result });
      if (secondary) check(1, { SECONDARY: result });
    }
  }
});

test("public package acceptance remains manual and executes its platform checks", () => {
  for (const name of ["windows-ota", "installer-upgrade", "packaged-cli"]) {
    const config = workflow(name);
    assert.equal(config.on.pull_request, undefined);
    assert(config.on.workflow_dispatch);
    assert(
      Object.values(config.jobs).some((job) =>
        job.steps.some((step) => step.run?.includes("scripts/qa/")),
      ),
    );
  }
  const guards = workflow("macos-ota-probe").jobs.guards;
  assert.equal(guards["runs-on"], "macos-15");
  assert(guards.steps.some((step) => step.run?.includes("xcrun clang")));
});
