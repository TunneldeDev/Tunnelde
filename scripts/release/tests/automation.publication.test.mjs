import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  branchSha,
  ensureRelease,
  prepareTaggedRelease,
  resolveTag,
  publishRelease,
} from "../automation.mjs";
import { versionContents } from "../version.mjs";

import {
  context,
  dev,
  fixture,
  generated,
  oldHead,
  publicationFixture,
} from "./automation.support.mjs";

test("tagged Beta publication retains historical releases and uses its full version title", async () => {
  const tag = "v0.26.2-beta.2";
  const f = publicationFixture(tag, {
    releases: [
      { id: 2, name: "Nightly", tag_name: "v0.26.2-beta.11.1", draft: false, prerelease: true },
      { id: 3, name: "v0.26.1", tag_name: "v0.26.1", draft: false, prerelease: false },
    ],
  });
  await publishRelease({ ...f, tag });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].publish.make_latest, "false");
  assert.equal(f.calls[0].publish.name, tag);
  assert.equal(f.calls[0].publish.draft, false);
});

test("a tagged snapshot can publish after dev advances, but divergent history is rejected", async () => {
  const tag = "v0.26.2-beta.1";
  const f = publicationFixture(tag, { refs: { "heads/dev": oldHead } });
  await publishRelease({ ...f, tag });
  assert.equal(f.calls.at(-1).publish.draft, false);
  const divergent = publicationFixture(tag, { refs: { "heads/dev": oldHead } });
  divergent.github.rest.repos.compareCommitsWithBasehead = async () => ({
    data: { status: "diverged" },
  });
  await assert.rejects(publishRelease({ ...divergent, tag }), /no longer in dev history/);
  assert.equal(
    divergent.calls.some((call) => call.publish),
    false,
  );
});

test("older Beta recovery preserves newer versions and cannot change latest stable", async () => {
  const tag = "v0.26.2-beta.2";
  const f = publicationFixture(tag, {
    releases: [
      {
        id: 2,
        name: "v0.26.2-beta.13.1",
        tag_name: "v0.26.2-beta.13.1",
        draft: false,
        prerelease: true,
      },
    ],
  });
  await publishRelease({ ...f, tag });
  assert.equal(f.calls[0].publish.make_latest, "false");
  assert.equal(
    f.calls.some((call) => call.deleteRelease),
    false,
  );
});

test("recovering an older stable release cannot move latest backwards", async () => {
  const tag = "v0.26.2";
  const f = publicationFixture(tag, {
    refs: { "heads/main": generated },
    releases: [{ id: 2, tag_name: "v0.27.0", draft: false, prerelease: false }],
  });
  await publishRelease({ ...f, tag });
  assert.equal(f.calls[0].publish.make_latest, "false");
  const latest = publicationFixture(tag, {
    refs: { "heads/main": generated },
  });
  await publishRelease({ ...latest, tag });
  assert.equal(latest.calls[0].publish.make_latest, "true");
  const advanced = publicationFixture(tag, {
    refs: {},
  });
  await publishRelease({ ...advanced, tag });
  assert.equal(advanced.calls.at(-1).publish.make_latest, "false");
});

test("retired Nightly tags cannot create, resume or publish releases", async () => {
  for (const tag of [
    `v0.26.2-alpha.1.d.10.g${dev.slice(0, 12)}`,
    `v0.26.2-beta.3.d.1.g${dev.slice(0, 12)}`,
  ]) {
    for (const operation of [ensureRelease, prepareTaggedRelease, publishRelease]) {
      const f = publicationFixture(tag);
      await assert.rejects(
        operation({ ...f, tag, sha: generated, body: "Notes." }),
        /Nightly publication is disabled/,
      );
      assert.equal(f.calls.length, 0);
    }
  }
});

test("direct tag publication validates all manifests, notes and branch ancestry", async () => {
  const tag = "v0.26.2-beta.1";
  const f = fixture({
    refs: { [`tags/${tag}`]: generated },
    gitCommits: {
      [generated]: { parents: [{ sha: dev }], message: `Release-source: ${dev}` },
    },
  });
  for (const [path, text] of Object.entries(versionContents(f.files, tag.slice(1))))
    f.contents.set(`${generated}:${path}`, text);
  f.contents.set(
    `${generated}:CHANGELOG.md`,
    `# Changelog\n\n## [Unreleased]\n\n## [${tag.slice(1)}]\n\n- Notes.\n`,
  );
  assert.equal(await prepareTaggedRelease({ ...f, tag }), tag);
  assert.equal(f.calls.find((call) => call.createRelease).createRelease.name, tag);
  f.contents.set(`${generated}:package.json`, JSON.stringify({ version: "0.0.0" }));
  await assert.rejects(prepareTaggedRelease({ ...f, tag }), /version manifests/);
});

test("annotated version tags are resolved to their immutable commit", async () => {
  const f = fixture();
  f.github.rest.git.getRef = async () => ({ data: { object: { type: "tag", sha: oldHead } } });
  f.github.rest.git.getTag = async () => ({ data: { object: { type: "commit", sha: dev } } });
  assert.equal(await resolveTag(f.github, context.repo, "v0.26.2-beta.1"), dev);
});

test("required checks stay bound to Actions and main protection has no bypass", () => {
  const ruleset = JSON.parse(
    readFileSync(new URL("../../../.github/main-ruleset.json", import.meta.url)),
  );
  assert.deepEqual(ruleset.bypass_actors, []);
  const checks = ruleset.rules.find((rule) => rule.type === "required_status_checks").parameters;
  assert.equal(checks.strict_required_status_checks_policy, true);
  assert(checks.required_status_checks.length > 0);
  for (const check of checks.required_status_checks) assert.equal(check.integration_id, 15368);
  assert.equal(typeof branchSha, "function");
});
