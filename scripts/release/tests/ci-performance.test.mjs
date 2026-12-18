import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import yaml from "js-yaml";
import { bash } from "../../ci/development/bash.mjs";

const workflow = (name) =>
  yaml.load(
    readFileSync(new URL(`../../../.github/workflows/${name}.yml`, import.meta.url), "utf8"),
  );

test("platform summaries require both default and debugger tests to succeed", () => {
  const ci = workflow("ci");
  const debuggerJob = ci.jobs["platform-debugger"];
  assert.deepEqual(debuggerJob.needs, "changes");
  assert.equal(debuggerJob.strategy["fail-fast"], false);
  assert.deepEqual(debuggerJob.strategy.matrix.include.map((entry) => entry.platform).sort(), [
    "Windows",
    "macOS",
  ]);
  assert(
    debuggerJob.steps.some((step) => step.run?.includes("--features debugger --lib debugger::")),
  );
  for (const platform of ["macos", "windows"]) {
    const application = ci.jobs[`${platform}-app-check`];
    assert.equal(debuggerJob.if, application.if);
    assert(!application.steps.some((step) => step.run?.includes("--features debugger")));
    const summary = ci.jobs[`required-${platform}`];
    assert.equal(summary.if, "always()");
    assert(summary.needs.includes(`${platform}-app-check`));
    assert(summary.needs.includes("platform-debugger"));
    const [step] = summary.steps;
    assert.equal(step.env.RESULT, `\${{ needs.${platform}-app-check.result }}`);
    assert.equal(step.env.DEBUGGER_RESULT, "${{ needs.platform-debugger.result }}");
    for (const selected of ["true", "false"]) {
      for (const result of ["success", "failure", "cancelled", "skipped"]) {
        for (const debuggerResult of ["success", "failure", "cancelled", "skipped"]) {
          const run = spawnSync(bash, ["-c", step.run], {
            env: {
              ...process.env,
              SELECTED: selected,
              RESULT: result,
              DEBUGGER_RESULT: debuggerResult,
            },
          });
          const pass =
            selected !== "true" || (result === "success" && debuggerResult === "success");
          assert.equal(run.status, pass ? 0 : 1);
        }
      }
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
