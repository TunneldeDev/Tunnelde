import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertPublishableTag,
  betaSequence,
  compareReleaseTags,
  releaseChannel,
  releaseTitle,
} from "../metadata/channels.mjs";
import { ensureRelease, prepareTaggedRelease, publishRelease } from "../publishing/releases.mjs";
import { prepareBeta } from "../publishing/snapshots.mjs";
import {
  dev,
  fixture,
  generated,
  history,
  oldHead,
  publicationFixture,
} from "./automation.support.mjs";

const withdrawn = "v3.0.0-beta.1";
const planFor = (f, version) => ({
  dev,
  version,
  files: f.files,
  history,
  release: { heading: `## [${version}] - 2026-12-22`, notes: "- Snapshot notes." },
});

test("withdrawn public Beta remains readable but cannot be published again", () => {
  assert.equal(releaseChannel(withdrawn), "beta");
  assert.equal(releaseTitle(withdrawn), withdrawn);
  assert.equal(betaSequence(withdrawn), 1n);
  assert.equal(compareReleaseTags(withdrawn, "v3.0.0-beta.2"), -1);
  assert.equal(compareReleaseTags(withdrawn, "v3.0.0"), -1);
  assert.throws(() => assertPublishableTag(withdrawn), /withdrawn/i);
  for (const tag of ["v3.0.0-beta.2", "v3.0.0", "v3.0.1-beta.1", "v2.14.0-beta.1"])
    assert.doesNotThrow(() => assertPublishableTag(tag));
});

test("Beta allocation uses the highest actual or withdrawn sequence for its target", async () => {
  for (const [version, existing, expected] of [
    ["3.0.0", null, "v3.0.0-beta.2"],
    ["3.0.0", "v3.0.0-beta.6", "v3.0.0-beta.7"],
    ["2.14.0", "v2.14.0-beta.6", "v2.14.0-beta.7"],
    ["3.0.1", null, "v3.0.1-beta.1"],
  ]) {
    const f = fixture({
      refs: existing ? { [`tags/${existing}`]: oldHead } : {},
      messages: { [oldHead]: `Release-source: ${oldHead}` },
    });
    assert.equal(await prepareBeta({ ...f, plan: planFor(f, version) }), expected);
    assert.equal(f.calls.find((call) => call.createRelease).createRelease.tag_name, expected);
    assert.equal(f.references[`tags/${expected}`], generated);
    if (existing) assert.equal(f.references[`tags/${existing}`], oldHead);
    else assert.equal(f.references[`tags/${withdrawn}`], undefined);
  }
});

test("a restored withdrawn tag is skipped during automatic same-source recovery", async () => {
  for (const draft of [undefined, true, false]) {
    const f = fixture({
      refs: { [`tags/${withdrawn}`]: oldHead },
      messages: { [oldHead]: `Release-source: ${dev}` },
      releases:
        draft === undefined
          ? []
          : [{ tag_name: withdrawn, target_commitish: oldHead, prerelease: true, draft }],
    });
    assert.equal(await prepareBeta({ ...f, plan: planFor(f, "3.0.0") }), "v3.0.0-beta.2");
    assert.equal(f.references[`tags/${withdrawn}`], oldHead);
    assert.equal(
      f.calls.find((call) => call.createRelease).createRelease.tag_name,
      "v3.0.0-beta.2",
    );
  }
});

test("an incomplete permitted Beta still resumes its existing same-source tag", async () => {
  const tag = "v3.0.0-beta.2";
  const f = fixture({ refs: { [`tags/${tag}`]: oldHead } });
  assert.equal(await prepareBeta({ ...f, plan: planFor(f, "3.0.0") }), tag);
  assert.equal(f.references[`tags/${tag}`], oldHead);
  assert.equal(
    f.calls.some((call) => call.commit || call.tree || call.createRef),
    false,
  );
  assert.equal(f.calls.find((call) => call.createRelease).createRelease.tag_name, tag);
});

test("all publication and recovery entry points reject absent or restored withdrawn tags", async () => {
  for (const restored of [false, true]) {
    for (const operation of [ensureRelease, prepareTaggedRelease, publishRelease]) {
      const f = restored ? publicationFixture(withdrawn) : fixture();
      await assert.rejects(
        operation({ ...f, tag: withdrawn, sha: generated, body: "Snapshot notes." }),
        /withdrawn/i,
      );
      assert.deepEqual(f.calls, []);
    }
  }
});
