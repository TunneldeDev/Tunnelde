import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import yaml from "js-yaml";
import { VERSION_PATHS } from "../metadata/version-files.mjs";

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

test("desktop versioning and workflows are independent of optional helper source", () => {
  assert(VERSION_PATHS.every((path) => !path.startsWith("native-helpers/")));
});

test("branch protection requires the remaining application checks without removed helper jobs", () => {
  for (const path of [".github/dev-ruleset.json", ".github/main-ruleset.json"]) {
    const rules = JSON.parse(read(path)).rules;
    const checks = rules
      .find((rule) => rule.type === "required_status_checks")
      .parameters.required_status_checks.map((check) => check.context);
    for (const name of [
      "Web",
      "Rust",
      "Repository hygiene",
      "Windows application check",
      "macOS application check",
      "PR policy",
    ])
      assert(checks.includes(name), `${path}: missing ${name}`);
  }
});

test("pull-request CI runs only for a non-draft reviewable head", () => {
  const ci = yaml.load(read(".github/workflows/ci.yml"));
  assert.deepEqual(new Set(ci.on.pull_request.branches), new Set(["main", "dev"]));
  assert(ci.on.pull_request.types.includes("ready_for_review"));
  for (const job of Object.values(ci.jobs))
    assert.equal(job.if, "github.event_name != 'pull_request' || !github.event.pull_request.draft");
});

test("PR policy runs on the ordinary pull_request event without checking out PR code", () => {
  const policy = yaml.load(read(".github/workflows/pr-policy.yml"));
  assert.deepEqual(new Set(policy.on.pull_request.branches), new Set(["main", "dev"]));
  assert(!Object.hasOwn(policy.on, "pull_request_target"));
  const checkouts = Object.values(policy.jobs).flatMap((job) =>
    job.steps.filter((step) => step.uses?.startsWith("actions/checkout@")),
  );
  assert(checkouts.length > 0);
  for (const checkout of checkouts) {
    assert.equal(checkout.with.ref, "${{ github.event.pull_request.base.ref || 'dev' }}");
    assert.equal(checkout.with["persist-credentials"], false);
  }
});

test("branch protection contexts are produced by named Actions jobs", () => {
  const actionJobs = new Set();
  for (const path of [".github/workflows/ci.yml", ".github/workflows/pr-policy.yml"]) {
    const workflow = yaml.load(read(path));
    for (const [id, job] of Object.entries(workflow.jobs)) actionJobs.add(job.name ?? id);
  }
  for (const path of [".github/dev-ruleset.json", ".github/main-ruleset.json"]) {
    const rules = JSON.parse(read(path)).rules;
    const checks = rules
      .find((rule) => rule.type === "required_status_checks")
      .parameters.required_status_checks.map((check) => check.context);
    for (const check of checks)
      assert(actionJobs.has(check), `${path}: required check "${check}" has no Actions job`);
  }
});
