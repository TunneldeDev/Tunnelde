import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { releasePlatforms } from "../publishing/platforms.mjs";

test("normal releases retain all four desktop architectures and explicit macOS targets", () => {
  const matrix = releasePlatforms();
  assert.deepEqual(
    new Set(matrix.map((item) => item.name)),
    new Set(["windows-x86_64", "macos-aarch64", "macos-x86_64", "linux-x86_64"]),
  );
  assert.equal(new Set(matrix.map((item) => item.name)).size, matrix.length);
  assert.deepEqual(
    new Set(matrix.filter((item) => item.name.startsWith("macos-")).map((item) => item.target)),
    new Set(["aarch64-apple-darwin", "x86_64-apple-darwin"]),
  );
  assert.deepEqual(
    matrix.filter((item) => item.name.startsWith("macos-")).map((item) => item.assetArch),
    ["aarch64", "x64"],
  );
});

test("release platform selection includes macOS targets for all channels and recovery", () => {
  assert.deepEqual(
    releasePlatforms("all").map((item) => item.name),
    ["windows-x86_64", "macos-aarch64", "macos-x86_64", "linux-x86_64"],
  );
  assert.deepEqual(
    releasePlatforms("macos-aarch64").map((item) => item.name),
    ["macos-aarch64"],
  );
  assert.deepEqual(
    releasePlatforms("macos-x86_64").map((item) => item.name),
    ["macos-x86_64"],
  );
  assert.deepEqual(
    releasePlatforms("windows-x86_64").map((item) => item.name),
    ["windows-x86_64"],
  );
  assert.deepEqual(
    releasePlatforms("linux-x86_64").map((item) => item.name),
    ["linux-x86_64"],
  );
});

test("recovery includes exactly one requested platform and cannot mutate future plans", () => {
  for (const item of releasePlatforms()) {
    const selected = releasePlatforms(item.name);
    assert.deepEqual(selected, [item]);
    selected[0].name = "modified";
    assert.deepEqual(releasePlatforms(item.name), [item]);
  }
  for (const invalid of ["", "linux", "all\nlinux-x86_64", "../linux", null, 1]) {
    assert.throws(() => releasePlatforms(invalid), /Unknown release platform/);
  }
});

test("a shared macOS packaging failure can be retried without rebuilding Linux or Windows", () => {
  assert.deepEqual(
    releasePlatforms("macos-all").map((item) => item.name),
    ["macos-aarch64", "macos-x86_64"],
  );
  const workflow = yaml.load(
    readFileSync(new URL("../../../.github/workflows/release.yml", import.meta.url), "utf8"),
  );
  assert(workflow.on.workflow_dispatch.inputs.platform.options.includes("macos-all"));
  assert.equal(
    workflow.jobs["cross-macos"].with.platform,
    "${{ inputs.platform == 'macos-all' && 'all' || inputs.platform }}",
  );
});

test("partial recovery keeps immutable source and complete publication checks", () => {
  const workflow = yaml.load(
    readFileSync(new URL("../../../.github/workflows/release.yml", import.meta.url), "utf8"),
  );
  assert.equal(
    workflow.jobs.build.strategy.matrix.include,
    "${{ fromJSON(needs.prepare.outputs.matrix) }}",
  );
  for (const [job, ref] of [
    [workflow.jobs.prepare, "${{ inputs.existing_tag }}"],
    [workflow.jobs.build, "${{ needs.prepare.outputs.tag }}"],
    [workflow.jobs.updater, "${{ needs.prepare.outputs.tag }}"],
  ]) {
    const checkout = job.steps.find(
      (step) => step.uses?.startsWith("actions/checkout@") && !step.with?.path,
    );
    assert.equal(checkout.with.ref, ref);
  }
  assert.deepEqual(
    new Set(workflow.jobs.updater.needs),
    new Set(["prepare", "build", "cross-macos", "package-macos"]),
  );
  const verification = workflow.jobs.updater.steps.findIndex((step) =>
    step.run?.includes("verify-assets.mjs"),
  );
  const publication = workflow.jobs.updater.steps.findIndex((step) =>
    step.with?.script?.includes("await publishRelease("),
  );
  assert(verification >= 0 && publication > verification);
  assert(!workflow.jobs.updater.steps[verification]["continue-on-error"]);
  assert.equal(workflow.jobs.updater.steps[verification].if, undefined);
});
