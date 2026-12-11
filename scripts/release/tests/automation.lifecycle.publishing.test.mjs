import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  checkPullRequest,
  ensureRelease,
  maintainReleasePr,
  nextVersion,
  planDevelopment,
  prepareBeta,
  prepareTaggedRelease,
  prepareStable,
  publishRelease,
  RELEASE_BRANCH,
  SOURCE_PATH,
} from "../automation.mjs";

import {
  baseline,
  dev,
  fixture,
  generated,
  main,
  oldHead,
  publicationFixture,
  repo,
} from "./automation.support.mjs";

test("release policy rejects legacy squashed preparations and source changes outside metadata", async () => {
  const f = fixture({
    pr: {
      number: 15,
      title: "chore(main): release 0.26.2",
      state: "open",
      head: { ref: RELEASE_BRANCH, sha: generated, repo },
      base: { ref: "main", sha: main, repo },
    },
  });
  f.contents.set(
    `${generated}:${SOURCE_PATH}`,
    JSON.stringify({ baseSha: main, sourceSha: dev, version: "0.26.2" }),
  );
  await assert.rejects(checkPullRequest({ ...f, number: 15 }), /regenerated/);
  f.contents.set(
    `${generated}:${SOURCE_PATH}`,
    JSON.stringify({ baseSha: main, sourceSha: dev, version: "0.26.2", history: "merge" }),
  );
  f.github.rest.git.getTree = async ({ tree_sha }) => ({
    data: {
      truncated: false,
      tree: [{ path: "app.ts", type: "blob", mode: "100644", sha: tree_sha }],
    },
  });
  await assert.rejects(checkPullRequest({ ...f, number: 15 }), /outside metadata \(app.ts\)/);
  f.github.rest.git.getTree = async () => ({ data: { tree: [], truncated: true } });
  await assert.rejects(checkPullRequest({ ...f, number: 15 }), /truncated/);
});

test("legacy release branches are rebuilt even when their source markers are current", async () => {
  const f = fixture({
    refs: { [`heads/${RELEASE_BRANCH}`]: oldHead },
    pr: {
      number: 15,
      title: "chore(main): release 0.26.2",
      state: "open",
      head: { ref: RELEASE_BRANCH, sha: oldHead, repo },
      base: { ref: "main", sha: main, repo },
    },
  });
  f.contents.set(`${oldHead}:${SOURCE_PATH}`, JSON.stringify({ baseSha: main, sourceSha: dev }));
  await maintainReleasePr({ ...f, plan: await planDevelopment(f) });
  assert.deepEqual(f.calls.find((call) => call.commit).commit.parents, [main, dev]);
  assert.equal(f.calls.find((call) => call.updateRef).updateRef.ref, `heads/${RELEASE_BRANCH}`);
});

test("an existing ready release PR is converted back to draft before its branch is refreshed", async () => {
  const f = fixture({
    refs: { [`heads/${RELEASE_BRANCH}`]: oldHead },
    pr: {
      number: 15,
      node_id: "PR_migration",
      draft: false,
      title: "chore(main): release 0.26.2",
      state: "open",
      head: { ref: RELEASE_BRANCH, sha: oldHead, repo },
      base: { ref: "main", sha: main, repo },
    },
  });
  f.contents.set(`${oldHead}:${SOURCE_PATH}`, JSON.stringify({ baseSha: main, sourceSha: dev }));
  await maintainReleasePr({ ...f, plan: await planDevelopment(f) });
  const draftIndex = f.calls.findIndex((call) => call.graphql);
  const updateIndex = f.calls.findIndex((call) => call.updateRef);
  assert.ok(draftIndex >= 0);
  assert.ok(draftIndex < updateIndex);
  assert.match(f.calls[draftIndex].graphql.query, /convertPullRequestToDraft/);
  assert.equal(f.calls[draftIndex].graphql.variables.id, "PR_migration");
  assert.equal(f.calls.at(-1).status.state, "success");
  assert.equal(
    f.calls.some((call) => call.dispatch),
    false,
  );
});

test("unchanged draft release PRs remain draft and skip duplicate CI", async () => {
  const pr = {
    number: 15,
    node_id: "PR_draft",
    draft: true,
    title: "chore(main): release 0.26.2",
    state: "open",
    head: { ref: RELEASE_BRANCH, sha: generated, repo },
    base: { ref: "main", sha: main, repo },
  };
  const f = fixture({ pr, refs: { [`heads/${RELEASE_BRANCH}`]: generated } });
  f.contents.set(
    `${generated}:${SOURCE_PATH}`,
    JSON.stringify({ baseSha: main, sourceSha: dev, version: "0.26.2", history: "merge" }),
  );
  assert.deepEqual(await maintainReleasePr({ ...f, plan: await planDevelopment(f) }), {
    number: 15,
    sha: generated,
  });
  assert.equal(
    f.calls.some((call) => call.graphql || call.updatePr || call.createPr || call.dispatch),
    false,
  );
});

test("rebased batches choose the highest semantic bump from retained commits", () => {
  const changes = (messages) => messages.map((message) => ({ commit: { message } }));
  assert.equal(
    nextVersion("0.26.1", changes(["fix: reconnect", "feat: sessions", "docs: usage"])),
    "0.27.0",
  );
  assert.equal(
    nextVersion(
      "1.2.3",
      changes(["feat: sessions", "fix(api)!: replace transport", "docs: usage"]),
    ),
    "2.0.0",
  );
  assert.equal(nextVersion("1.2.3", changes(["docs: usage", "fix: reconnect"])), "1.2.4");
});

test("merge settings retain linear contributions and preserve original history in stable promotions", () => {
  const settings = JSON.parse(
    readFileSync(new URL("../../../.github/repository-settings.json", import.meta.url)),
  );
  assert.equal(settings.allow_rebase_merge, true);
  assert.equal(settings.allow_squash_merge, true);
  assert.equal(settings.allow_merge_commit, true);
  for (const [branch, methods] of [
    ["dev", ["squash", "rebase"]],
    ["main", ["merge"]],
  ]) {
    const ruleset = JSON.parse(
      readFileSync(new URL(`../../../.github/${branch}-ruleset.json`, import.meta.url)),
    );
    assert.deepEqual(
      ruleset.rules.find((rule) => rule.type === "pull_request").parameters.allowed_merge_methods,
      methods,
    );
    assert.equal(
      ruleset.rules.some((rule) => rule.type === "required_linear_history"),
      branch === "dev",
    );
    for (const required of ["deletion", "non_fast_forward", "required_status_checks"])
      assert.ok(ruleset.rules.some((rule) => rule.type === required));
    assert.deepEqual(ruleset.bypass_actors, []);
  }
});

test("tag is created before a draft; stable recovery is idempotent and never moves tags", async () => {
  const f = fixture({
    messages: { [baseline]: `Release-source: ${baseline}` },
  });
  assert.equal(await ensureRelease({ ...f, tag: "v0.26.2", sha: main, body: "Notes" }), "v0.26.2");
  assert.ok(
    f.calls.findIndex((call) => call.createRef) < f.calls.findIndex((call) => call.createRelease),
  );
  const retry = fixture({
    refs: { "tags/v0.26.2": main },
    releases: [{ tag_name: "v0.26.2", target_commitish: main, prerelease: false, draft: true }],
    messages: { [baseline]: `Release-source: ${baseline}` },
  });
  assert.equal(
    await ensureRelease({ ...retry, tag: "v0.26.2", sha: main, body: "Notes" }),
    "v0.26.2",
  );
  assert.deepEqual(retry.calls, []);
  retry.references["tags/v0.26.2"] = dev;
  await assert.rejects(
    ensureRelease({ ...retry, tag: "v0.26.2", sha: main, body: "Notes" }),
    /elsewhere/,
  );
});

test("published releases are never rebuilt and channel mismatches are rejected", async () => {
  const f = fixture({
    refs: { "tags/v0.26.2": main },
    releases: [{ tag_name: "v0.26.2", target_commitish: main, prerelease: false, draft: false }],
    messages: { [baseline]: `Release-source: ${baseline}` },
  });
  assert.equal(await ensureRelease({ ...f, tag: "v0.26.2", sha: main, body: "Notes" }), "");
  await assert.rejects(
    ensureRelease({ ...f, tag: "v0.26.2", sha: main, body: "Notes", prerelease: true }),
    /channel/,
  );
});

test("Beta uses versioned manifests, its own immutable tag and does not become latest stable", async () => {
  const f = fixture();
  const plan = await planDevelopment(f);
  const tag = await prepareBeta({ ...f, plan });
  assert.equal(tag, "v0.26.2-beta.1");
  const release = f.calls.find((call) => call.createRelease).createRelease;
  assert.equal(release.prerelease, true);
  assert.equal(release.make_latest, "false");
  assert.equal(release.name, tag);
  assert.deepEqual(f.calls.find((call) => call.commit).commit.parents, [dev]);
  assert.ok(f.contents.get(`${generated}:CITATION.cff`).includes("0.26.2-beta.1"));
});

test("beta sequences advance numerically using tags even after releases are retired", async () => {
  const f = fixture({
    refs: {
      "tags/v0.26.2-beta.7": baseline,
      "tags/v0.26.2-beta.8": oldHead,
      "tags/v0.26.2-beta.99-invalid": main,
    },
    messages: {
      [baseline]: `Release-source: ${baseline}`,
      [oldHead]: `Release-source: ${oldHead}`,
    },
  });
  assert.equal(await prepareBeta({ ...f, plan: await planDevelopment(f) }), "v0.26.2-beta.9");
  assert.equal(f.references["tags/v0.26.2-beta.8"], oldHead);
});

test("each target stable version starts its own beta sequence at one", async () => {
  for (const version of ["0.26.3", "0.27.0", "1.0.0"]) {
    const f = fixture({ refs: { "tags/v0.26.2-beta.99.2": oldHead } });
    const plan = { ...(await planDevelopment(f)), version };
    assert.equal(await prepareBeta({ ...f, plan }), `v${version}-beta.1`);
  }
});

test("beta.9 can be retried but a new source cannot allocate beta.10 or recycle historical numbers", async () => {
  for (const suffix of [".9", ".10", ".11", "12", ".99.2"]) {
    const tag = `v0.26.2-beta${suffix}`;
    const f = fixture({
      refs: { [`tags/${tag}`]: oldHead },
      messages: { [oldHead]: `Release-source: ${oldHead}` },
    });
    await assert.rejects(
      prepareBeta({ ...f, plan: await planDevelopment(f) }),
      /sequence exhausted/,
    );
    assert.equal(
      f.calls.some((call) => call.commit || call.tree || call.createRef || call.createRelease),
      false,
    );
    assert.equal(f.references[`tags/${tag}`], oldHead);
  }
  const tag = "v0.26.2-beta.9";
  const retry = fixture({ refs: { [`tags/${tag}`]: generated } });
  assert.equal(await prepareBeta({ ...retry, plan: await planDevelopment(retry) }), tag);
  assert.equal(
    retry.calls.some((call) => call.commit),
    false,
  );
});

test("all publishing entry points reject out-of-policy Beta tags before mutation", async () => {
  for (const tag of ["v0.26.2-beta.10", "v0.26.2-beta.11", "v0.26.2-beta12", "v0.26.2-beta.2.1"]) {
    for (const operation of [prepareTaggedRelease, publishRelease]) {
      const f = publicationFixture(tag);
      await assert.rejects(operation({ ...f, tag }), /Release policy/);
      assert.deepEqual(f.calls, []);
    }
    const f = fixture({ refs: { [`tags/${tag}`]: generated } });
    await assert.rejects(
      ensureRelease({ ...f, tag, sha: generated, body: "Notes" }),
      /Release policy/,
    );
    await assert.rejects(prepareBeta({ ...f, plan: await planDevelopment(f) }), /Release policy/);
    assert.equal(
      f.calls.some((call) => call.commit || call.tree || call.createRef || call.createRelease),
      false,
    );
  }
});

test("historical multipart Beta tags reserve their original sequence", async () => {
  const tag = "v0.26.2-beta.2.1";
  const f = fixture({
    refs: { [`tags/${tag}`]: oldHead },
    messages: { [oldHead]: `Release-source: ${oldHead}` },
  });
  assert.equal(await prepareBeta({ ...f, plan: await planDevelopment(f) }), "v0.26.2-beta.3");
  assert.equal(f.references[`tags/${tag}`], oldHead);
});

test("an interrupted preparation resumes the reserved tag and a published source is skipped", async () => {
  const tag = "v0.26.2-beta.1";
  const f = fixture({ refs: { [`tags/${tag}`]: generated } });
  assert.equal(await prepareBeta({ ...f, plan: await planDevelopment(f) }), tag);
  assert.equal(
    f.calls.some((call) => call.commit),
    false,
  );
  const published = fixture({
    refs: { [`tags/${tag}`]: generated },
    releases: [{ tag_name: tag, target_commitish: generated, prerelease: true, draft: false }],
  });
  assert.equal(await prepareBeta({ ...published, plan: await planDevelopment(published) }), "");
  assert.equal(
    published.calls.some((call) => call.createRelease || call.commit),
    false,
  );
});

test("retrying a Beta rejects mismatched release sources", async () => {
  const tag = "v0.26.2-beta.1";
  const f = fixture({
    refs: { [`tags/${tag}`]: generated },
    releases: [{ tag_name: tag, target_commitish: oldHead, prerelease: true, draft: true }],
  });
  await assert.rejects(prepareBeta({ ...f, plan: await planDevelopment(f) }), /source\/channel/);
});

test("main migration skips publication and stable preparation requires reviewed promotion metadata", async () => {
  const f = fixture();
  assert.equal(await prepareStable(f), "");
  f.files[SOURCE_PATH] = JSON.stringify({ sourceSha: baseline, baseSha: main, version: "0.26.1" });
  f.gitCommits[baseline] = {
    parents: [{ sha: main }],
    message: `Release-source: ${baseline}`,
  };
  assert.equal(await prepareStable(f), "v0.26.1");
  f.files[SOURCE_PATH] = JSON.stringify({ sourceSha: dev, baseSha: baseline, version: "0.26.1" });
  await assert.rejects(prepareStable(f), /reviewed release promotion/);
});

test("stable releases tag the exact reviewed merge while retaining the original dev ancestry", async () => {
  const f = fixture({
    refs: { "heads/main": oldHead, "heads/dev": baseline },
    gitCommits: {
      [oldHead]: { tree: { sha: generated }, parents: [{ sha: main }, { sha: generated }] },
      [baseline]: { parents: [{ sha: main }], message: `Release-source: ${dev}` },
    },
  });
  f.files[SOURCE_PATH] = JSON.stringify({
    sourceSha: dev,
    baseSha: main,
    version: "0.26.1",
    history: "merge",
  });
  assert.equal(await prepareStable(f), "v0.26.1");
  assert.equal(f.calls.find((call) => call.createRelease).createRelease.target_commitish, oldHead);
  assert.equal(f.references["tags/v0.26.1"], oldHead);
});

test("stable merge validation refuses squash, rebase, unreviewed content and broken ancestry", async () => {
  for (const invalid of ["squash", "rebase", "base", "tree", "source"]) {
    const f = fixture({ refs: { "heads/main": oldHead } });
    f.files[SOURCE_PATH] = JSON.stringify({
      sourceSha: dev,
      baseSha: main,
      version: "0.26.1",
      history: "merge",
    });
    f.gitCommits[oldHead] = {
      tree: { sha: invalid === "tree" ? oldHead : generated },
      parents: (invalid === "squash"
        ? [main]
        : invalid === "rebase"
          ? [generated]
          : invalid === "base"
            ? [baseline, generated]
            : [main, generated]
      ).map((sha) => ({ sha })),
    };
    if (invalid === "source")
      f.gitCommits[generated] = { tree: { sha: generated }, parents: [{ sha: main }] };
    await assert.rejects(
      prepareStable(f),
      /merge commit|reviewed release tree|reviewed main and dev/,
    );
    assert.equal(
      f.calls.some((call) => call.createRef || call.createRelease),
      false,
    );
  }
});
