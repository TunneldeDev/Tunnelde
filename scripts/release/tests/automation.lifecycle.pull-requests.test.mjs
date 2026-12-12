import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkPullRequest,
  maintainReleasePr,
  planDevelopment,
  RELEASE_BRANCH,
  SOURCE_PATH,
} from "../automation.mjs";

import {
  baseline,
  context,
  dev,
  fixture,
  generated,
  main,
  oldHead,
  repo,
  sha,
  source,
} from "./automation.support.mjs";

test("release policy ignores stale PR base.sha and resolves actual main/dev refs", async () => {
  const pr = {
    number: 15,
    title: "chore(main): release 0.26.2",
    state: "open",
    head: { ref: RELEASE_BRANCH, sha: generated, repo },
    base: { ref: "main", sha: baseline, repo },
  };
  const f = fixture({ pr });
  f.contents.set(
    `${generated}:${SOURCE_PATH}`,
    JSON.stringify({ baseSha: main, sourceSha: dev, version: "0.26.2", history: "merge" }),
  );
  await checkPullRequest({ ...f, number: 15 });
  assert.equal(f.calls.at(-1).status.state, "success");
  f.references["heads/main"] = sha("f");
  await assert.rejects(checkPullRequest({ ...f, number: 15 }), /main moved/);
  assert.equal(f.calls.at(-1).status.state, "failure");
});

test("contributions target dev, and invalid titles fail on the actual head", async () => {
  const f = fixture();
  await checkPullRequest({ ...f, number: 15 });
  assert.equal(f.calls.at(-1).status.sha, oldHead);
  const pr = {
    number: 15,
    title: "fix: hotfix",
    state: "open",
    head: { ref: "fix/a", sha: oldHead, repo },
    base: { ref: "main", sha: baseline, repo },
  };
  const bad = fixture({ pr });
  await assert.rejects(checkPullRequest({ ...bad, number: 15 }), /Contributions target dev/);
});

test("pull request policy uses the native Actions check without writing a duplicate status", async () => {
  const f = fixture();
  await checkPullRequest({
    ...f,
    context: { ...context, eventName: "pull_request" },
    number: 15,
  });
  assert.equal(
    f.calls.some((call) => call.status),
    false,
  );
});

test("PR policy validates all retained subjects while allowing commit bodies and trailers", async () => {
  const f = fixture({
    pr: {
      number: 15,
      title: "feat: improve sessions",
      state: "open",
      commits: 3,
      head: { ref: "feat/sessions", sha: oldHead, repo },
      base: { ref: "dev", sha: main, repo },
    },
    prCommits: [
      { sha: baseline, commit: { message: "feat(sessions): add profiles\n\nAn explanation." } },
      {
        sha: dev,
        commit: { message: "fix: handle reconnect\n\nCo-authored-by: Other <other@example.com>" },
      },
      {
        sha: oldHead,
        commit: { message: "refactor(api)!: replace sessions\n\nBREAKING CHANGE: remove old API" },
      },
    ],
  });
  await checkPullRequest({ ...f, number: 15 });
  assert.equal(f.calls.at(-1).status.state, "success");
  assert.match(f.calls.at(-1).status.description, /all 3 commit subjects/);
});

test("a valid PR title cannot hide invalid intermediate commits before rebase merging", async () => {
  const f = fixture({
    pr: {
      number: 15,
      title: "fix: reconnect",
      state: "open",
      commits: 2,
      head: { ref: "fix/reconnect", sha: oldHead, repo },
      base: { ref: "dev", sha: main, repo },
    },
    prCommits: [
      { sha: baseline, commit: { message: "fixup! try again" } },
      { sha: oldHead, commit: { message: "fix: reconnect" } },
    ],
  });
  await assert.rejects(
    checkPullRequest({ ...f, number: 15 }),
    /Conventional Commit subjects: ccccccc/,
  );
  assert.equal(f.calls.at(-1).status.state, "failure");
  assert.equal(f.calls.at(-1).status.sha, oldHead);
});

test("PR policy rejects truncated, changed and duplicate commit history", async () => {
  for (const [count, prCommits] of [
    [1, []],
    [1, [{ ...source, sha: dev }]],
    [
      2,
      [
        { ...source, sha: oldHead },
        { ...source, sha: oldHead },
      ],
    ],
    [251, [{ ...source, sha: oldHead }]],
  ]) {
    const f = fixture({
      pr: {
        number: 15,
        title: "fix: reconnect",
        state: "open",
        commits: count,
        head: { ref: "fix/reconnect", sha: oldHead, repo },
        base: { ref: "dev", sha: main, repo },
      },
      prCommits,
    });
    await assert.rejects(
      checkPullRequest({ ...f, number: 15, wait: async () => {} }),
      count > 250 ? /more than 250 commits/ : /commit history is still changing/,
    );
    assert.equal(f.calls.at(-1).status.state, "failure");
  }
});

test("PR checks recover when metadata and commit lists converge after a ref update", async () => {
  const f = fixture();
  const originalGet = f.github.rest.pulls.get;
  let reads = 0;
  let lists = 0;
  const delays = [];
  f.github.rest.pulls.get = async (...args) => {
    const result = await originalGet(...args);
    reads++;
    if (reads === 1) result.data.head.sha = baseline;
    if (reads === 2) result.data.commits = 2;
    return result;
  };
  f.github.rest.pulls.listCommits = async () => {
    lists++;
    return [{ ...source, sha: lists === 1 ? baseline : oldHead }];
  };
  await checkPullRequest({
    ...f,
    number: 15,
    expectedHead: oldHead,
    wait: async (ms) => delays.push(ms),
  });
  assert.deepEqual(delays, [1000, 2000]);
  assert.equal(reads, 3);
  assert.equal(f.calls.at(-1).status.state, "success");
  assert.equal(f.calls.at(-1).status.sha, oldHead);
});

test("consistent but stale snapshots never approve a different generated head", async () => {
  const f = fixture();
  const delays = [];
  await assert.rejects(
    checkPullRequest({
      ...f,
      number: 15,
      expectedHead: generated,
      wait: async (ms) => delays.push(ms),
    }),
    /commit history is still changing/,
  );
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000]);
  assert.equal(f.calls.at(-1).status.state, "failure");
});

test("invalid subjects are still rejected after a stale snapshot recovers", async () => {
  const f = fixture();
  let reads = 0;
  f.github.rest.pulls.listCommits = async () =>
    ++reads === 1 ? [] : [{ ...source, sha: oldHead, commit: { message: "fixup! unfinished" } }];
  await assert.rejects(
    checkPullRequest({ ...f, number: 15, wait: async () => {} }),
    /Conventional Commit subjects/,
  );
  assert.equal(f.calls.at(-1).status.state, "failure");
});

test("unchanged generated release PRs recheck policy without duplicating CI", async () => {
  const pr = {
    number: 15,
    node_id: "PR_ready",
    draft: false,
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
  assert.deepEqual(
    f.calls.filter((call) => !call.compare).map((call) => Object.keys(call)[0]),
    ["graphql", "status"],
  );
  assert.match(f.calls.find((call) => call.graphql).graphql.query, /convertPullRequestToDraft/);
  assert.equal(f.calls.at(-1).status.state, "success");
});

test("generated release PRs retain individual dev commits and validate their actual parents", async () => {
  const f = fixture({
    pr: {
      number: 15,
      title: "chore(main): release 0.26.2",
      state: "open",
      commits: 2,
      head: { ref: RELEASE_BRANCH, sha: generated, repo },
      base: { ref: "main", sha: main, repo },
    },
    prCommits: [
      { ...source, sha: baseline },
      { ...source, sha: generated },
    ],
  });
  f.contents.set(
    `${generated}:${SOURCE_PATH}`,
    JSON.stringify({ baseSha: main, sourceSha: dev, version: "0.26.2", history: "merge" }),
  );
  await checkPullRequest({ ...f, number: 15 });
  assert.equal(f.calls.at(-1).status.state, "success");
  for (const parents of [[main], [dev], [dev, main], [main, baseline]]) {
    f.gitCommits[generated] = {
      tree: { sha: generated },
      parents: parents.map((sha) => ({ sha })),
    };
    await assert.rejects(
      checkPullRequest({ ...f, number: 15 }),
      /retain the reviewed main and dev/,
    );
    assert.equal(f.calls.at(-1).status.state, "failure");
  }
});
