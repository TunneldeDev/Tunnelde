import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import yaml from "js-yaml";
import { planDevelopment } from "../planning/promotion.mjs";
import { prepareBeta, selectBeta } from "../publishing/snapshots.mjs";
import { dev, fixture, generated, main, oldHead } from "./automation.support.mjs";

const tag = "v0.26.2-beta.1";
const workflow = (name) =>
  yaml.load(
    readFileSync(new URL(`../../../.github/workflows/${name}.yml`, import.meta.url), "utf8"),
  );

function noWrites(f) {
  assert(
    !f.calls.some(
      ({ tree, commit, createRef, createRelease, dispatch }) =>
        tree || commit || createRef || createRelease || dispatch,
    ),
  );
}

test("a new Beta requires successful CI for the selected dev commit before allocating a number", async () => {
  const f = fixture();
  const plan = await planDevelopment(f);
  const expected = await selectBeta({ ...f, plan });
  assert.deepEqual(expected, { main, dev, tag, existingSha: null });
  await assert.rejects(prepareBeta({ ...f, plan, verifiedSha: dev }), /Incomplete CI/);
  for (const verifiedSha of [undefined, "", oldHead]) {
    await assert.rejects(prepareBeta({ ...f, plan, expected, verifiedSha }), /Incomplete CI/);
    noWrites(f);
  }
  assert.equal(await prepareBeta({ ...f, plan, expected, verifiedSha: dev }), tag);
  assert.deepEqual(f.calls.find((c) => c.commit).commit.parents, [dev]);
  assert.equal(f.references["tags/" + tag], generated);
});

test("moving either branch or the Beta sequence invalidates a completed preflight", async () => {
  for (const ref of ["heads/dev", "heads/main", "tags/" + tag]) {
    const f = fixture({ messages: { [oldHead]: `Release-source: ${oldHead}` } });
    const plan = await planDevelopment(f);
    const expected = await selectBeta({ ...f, plan });
    f.references[ref] = oldHead;
    const current = await planDevelopment(f);
    await assert.rejects(
      prepareBeta({ ...f, plan: current, expected, verifiedSha: dev }),
      /changed during verification/,
    );
    noWrites(f);
  }
});

test("Beta selection skips empty or public snapshots and cannot turn recovery into a new release", async () => {
  const empty = fixture({ commits: [] });
  assert.equal(await selectBeta({ ...empty, plan: await planDevelopment(empty) }), null);
  noWrites(empty);
  for (const draft of [true, false]) {
    const f = fixture({
      refs: { ["tags/" + tag]: generated },
      releases: [{ tag_name: tag, target_commitish: generated, prerelease: true, draft }],
    });
    const plan = await planDevelopment(f);
    const expected = await selectBeta({ ...f, plan });
    if (draft) {
      assert.equal(expected.existingSha, generated);
      assert.equal(await prepareBeta({ ...f, plan, expected }), tag);
      delete f.references["tags/" + tag];
      await assert.rejects(prepareBeta({ ...f, plan, expected }), /changed during verification/);
    } else assert.equal(expected, null);
    noWrites(f);
  }
  const exhausted = fixture({
    refs: { "tags/v0.26.2-beta.9": oldHead },
    messages: { [oldHead]: `Release-source: ${oldHead}` },
  });
  await assert.rejects(
    selectBeta({ ...exhausted, plan: await planDevelopment(exhausted) }),
    /sequence exhausted/,
  );
  noWrites(exhausted);
});

test("Prepare Beta gates writes on a read-only full workflow or an existing tag", () => {
  const beta = workflow("beta");
  const { plan, verify, prepare } = beta.jobs;
  assert.equal(beta.permissions.contents, "read");
  assert.equal(plan.outputs.dev, "${{ steps.snapshot.outputs.dev }}");
  assert.equal(verify.needs, "plan");
  assert.equal(verify.if, "needs.plan.outputs.mode == 'new'");
  assert.equal(verify.uses, "./.github/workflows/ci.yml");
  assert.equal(verify.with.source_sha, "${{ needs.plan.outputs.dev }}");
  assert.deepEqual(verify.permissions, { contents: "read" });
  assert.equal(verify.secrets, undefined);
  assert.deepEqual(prepare.needs, ["plan", "verify"]);
  assert.equal(
    prepare.if.replace(/\s+/g, " "),
    "!cancelled() && needs.plan.result == 'success' && " +
      "((needs.plan.outputs.mode == 'new' && needs.verify.result == 'success') || " +
      "(needs.plan.outputs.mode == 'resume' && needs.verify.result == 'skipped'))",
  );
  assert.equal(prepare.steps[0].with.ref, verify.with.source_sha);
  const publish = prepare.steps.find((step) => step.with?.script?.includes("await prepareBeta("));
  assert.equal(publish.env.SELECTION, "${{ needs.plan.outputs.selection }}");
  assert.equal(publish.env.VERIFIED_SHA, "${{ needs.verify.outputs.verified_sha }}");
  assert.match(publish.with.script, /expected, verifiedSha: process\.env\.VERIFIED_SHA/);
});

test("the full workflow pins project checkouts and returns a SHA only after all summaries pass", () => {
  const ci = workflow("ci");
  const call = ci.on.workflow_call;
  assert(call.inputs.source_sha.required);
  const { jobs } = ci;
  const ref = jobs.changes.steps[0].with.ref;
  assert.equal(
    ref,
    "${{ inputs.source_sha || (github.base_ref == 'main' && github.event.pull_request.head.sha) || github.sha }}",
  );
  assert.equal(jobs.changes.steps.find((s) => s.id === "select").env.SOURCE_SHA, ref);
  for (const id of ["web", "web-tests", "rust", "rust-debugger", "windows-app-check"]) {
    assert.equal(jobs[id].needs, "changes");
    assert.equal(jobs[id].steps[0].with.ref, ref);
  }
  assert.equal(jobs["macos-cross-check"].needs, "changes");
  assert.equal(jobs["macos-cross-check"].uses, "./.github/workflows/macos-cross-build.yml");
  assert.equal(jobs["macos-cross-check"].with.source_ref, ref);
  assert.equal(jobs["macos-cross-check"].with.ci, true);
  for (const id of ["required-web", "required-rust", "required-macos", "required-windows"]) {
    assert.equal(jobs[id].steps[0].id, "require");
    assert.equal(
      jobs[id].outputs.verified_sha,
      "${{ steps.require.outcome == 'success' && inputs.source_sha || '' }}",
    );
    assert(
      call.outputs.verified_sha.value.includes(
        `jobs.${id}.outputs.verified_sha == inputs.source_sha &&`,
      ),
    );
  }
});
