import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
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

test("one macOS runner executes all three required suites while Windows retains its matrix", () => {
  const { jobs, env } = workflow("ci");
  const mac = jobs["macos-app-check"];
  const windows = jobs["windows-app-check"];
  assert.equal(mac.strategy?.matrix, undefined);
  assert.equal(mac.env?.CI_RUST_SUITE ?? env.CI_RUST_SUITE, "default");
  assert.deepEqual(windows.strategy.matrix.suite, ["default", "cli", "debugger"]);
  assert.equal(windows.strategy["fail-fast"], false);
  assert.equal(windows.env.CI_RUST_SUITE, "${{ matrix.suite }}");
  for (const job of [mac, windows]) {
    for (const [command, condition] of [
      ["--lib --no-run", "env.CI_RUST_SUITE == 'default'"],
      ["run-platform-tests.mjs platform", "env.CI_RUST_SUITE == 'default'"],
      ["--test automation_cli", "runner.os == 'macOS' || env.CI_RUST_SUITE == 'cli'"],
      ["--features debugger --lib debugger::", "runner.os == 'macOS' || env.CI_RUST_SUITE == 'debugger'"],
    ]) {
      const step = job.steps.find((candidate) => candidate.run?.includes(command));
      assert.equal(step?.if, condition, command);
      assert(!step["continue-on-error"], command);
    }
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
    assert.equal(
      step.env.SELECTED,
      group === "web" ? "${{ needs.changes.outputs.web }}" : "${{ needs.changes.outputs.native }}",
    );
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
