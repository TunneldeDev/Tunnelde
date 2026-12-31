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

test("Windows shares one library build and repeats native CLI scenarios", () => {
  const { jobs } = workflow("ci");
  for (const job of [jobs["windows-app-check"]]) {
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

test("macOS compilation and build measurement use Linux for both explicit targets", () => {
  assert.equal(workflow("ci").jobs["macos-cross-check"].uses, "./.github/workflows/macos-cross-build.yml");
  assert.equal(workflow("build-performance").jobs.measure["runs-on"], "ubuntu-24.04");
  assert.equal(workflow("macos-cross-build").jobs.build["runs-on"], "ubuntu-24.04");
  const crossBuild = readFileSync(
    new URL("../../../.github/workflows/macos-cross-build.yml", import.meta.url),
    "utf8",
  );
  const measureBuild = readFileSync(
    new URL("../../ci/build/measure-build.mjs", import.meta.url),
    "utf8",
  );
  assert.match(crossBuild, /macos-architecture\.mjs/);
  assert.match(measureBuild, /assertMachOArchitecture/);
  const mac = releasePlatforms().filter((entry) => entry.name.startsWith("macos-"));
  assert.deepEqual(mac.map((entry) => entry.target).sort(), [
    "aarch64-apple-darwin",
    "x86_64-apple-darwin",
  ]);
  for (const entry of mac) {
    assert.equal(entry.platform, undefined);
    assert.equal(entry.args, "--target " + entry.target);
  }
});

test("required summaries only skip drafts and explicitly unselected checks", () => {
  const { jobs } = workflow("ci");
  for (const [group, primary, secondary] of [
    ["web", "web", "web-tests"],
    ["rust", "rust", "rust-debugger"],
    ["macos", "macos-cross-check"],
    ["windows", "windows-app-check"],
  ]) {
    const summary = jobs["required-" + group];
    assert.equal(
      summary.if,
      "always() && github.event_name != 'push' && !github.event.pull_request.draft",
    );
    for (const id of ["changes", primary, secondary].filter(Boolean))
      assert(summary.needs.includes(id));
    const [step] = summary.steps;
    assert.equal(
      step.env.LIMITED,
      "${{ github.event_name == 'pull_request' && github.base_ref == 'dev' }}",
    );
    assert.equal(step.env.CHANGES, "${{ needs.changes.result }}");
    const output = { web: "web", rust: "native", macos: "platform", windows: "platform" }[group];
    assert.equal(step.env.SELECTED, "${{ needs.changes.outputs." + output + " }}");
    assert.equal(step.env.RESULT, "${{ needs." + primary + ".result }}");
    if (secondary) assert.equal(step.env.SECONDARY, "${{ needs." + secondary + ".result }}");
    const check = (expected, overrides = {}) => {
      const run = spawnSync(bash, ["-ec", step.run], {
        env: {
          ...process.env,
          LIMITED: "true",
          GITHUB_STEP_SUMMARY: "/dev/null",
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
    check(0, { LIMITED: "false" });
    check(1, { LIMITED: "false", SELECTED: "false", RESULT: "skipped", SECONDARY: "skipped" });
    check(0, { SELECTED: "false", RESULT: "skipped", SECONDARY: "skipped" });
    check(1, { SELECTED: "false", RESULT: "failure" });
    check(1, { CHANGES: "failure", SELECTED: "false" });
    check(1, { SELECTED: "" });
    for (const result of ["failure", "cancelled", "skipped"]) {
      check(1, { RESULT: result });
      if (secondary) check(1, { SECONDARY: result });
    }
  }
});

test("public macOS OTA selects only hosted Apple Silicon or Intel runners", () => {
  const { on, jobs, concurrency, permissions } = workflow("macos-public-ota");
  const intel = on.workflow_dispatch.inputs.use_intel_macos_runner;
  assert.equal(intel?.type, "boolean");
  assert.equal(intel.default, false);
  assert.equal(
    jobs.original["runs-on"],
    "${{ inputs.use_intel_macos_runner && 'macos-15-intel' || 'macos-15' }}",
  );
  assert.match(concurrency.group, /inputs\.use_intel_macos_runner/);
  assert.deepEqual(permissions, { contents: "read" });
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
  const { jobs } = workflow("ci");
  const native = "bash scripts/qa/macos-upgrade/check-native.sh";
  assert(workflow("release").jobs["package-macos"].steps.some(
    (step) => step.run === native && step["working-directory"] === ".release-tools",
  ));
  for (const script of ["archive_test.py", "credential_test.py"])
    assert(jobs.web.steps.some((step) => step.run?.includes(script)));
  for (const [name, job] of [
    ["macos-ota-probe", "probe"],
    ["macos-public-ota", "original"],
  ]) {
    const config = workflow(name);
    assert.deepEqual(Object.keys(config.on), ["workflow_dispatch"]);
    const { steps } = config.jobs[job];
    const guard = steps.findIndex((step) => step.run === native + " " + job);
    const acceptance = steps.findIndex((step) =>
      step.run?.startsWith("node scripts/qa/macos-upgrade/"),
    );
    assert(guard >= 0 && guard < acceptance);
  }
});
