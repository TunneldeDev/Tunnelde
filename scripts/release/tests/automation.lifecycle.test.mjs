import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkPullRequest,
  maintainReleasePr,
  nextVersion,
  planDevelopment,
  prepareBeta,
  readText,
  SOURCE_PATH,
  validateTitle,
} from "../automation.mjs";
import { VERSION_PATHS, versionContents } from "../version.mjs";
import { TARGET_PATH } from "../planning/target.mjs";

import {
  baseline,
  context,
  dev,
  fixture,
  generated,
  history,
  main,
  marker,
  prepareVerifiedBeta,
  source,
  versionFiles,
} from "./automation.support.mjs";

test("conventional titles and automatic semantic versioning", () => {
  for (const title of [
    "fix(deps): update parser",
    "feat!: replace API",
    "ci: release",
    "chore(main): release 1.0.1",
  ])
    assert.doesNotThrow(() => validateTitle(title));
  for (const title of ["Update stuff", "fix: ", "feat: one\nfix: two"])
    assert.throws(() => validateTitle(title));
  const changes = (message) => [{ commit: { message } }];
  assert.equal(nextVersion("0.26.1", changes("fix: paste")), "0.26.2");
  assert.equal(nextVersion("0.26.1", changes("feat: themes")), "0.27.0");
  assert.equal(nextVersion("0.26.1", changes("feat!: replace API")), "0.27.0");
  assert.equal(
    nextVersion("1.2.3", changes("fix: replacement\n\nBREAKING CHANGE: remove API")),
    "2.0.0",
  );
  assert.equal(nextVersion("1.2.3", changes("docs: guide")), "1.2.4");
});

test("immutable source reads retry transient GitHub server errors only", async () => {
  const f = fixture();
  const original = f.github.rest.repos.getContent;
  const delays = [];
  let reads = 0;
  f.github.rest.repos.getContent = async (args) => {
    if (++reads <= 2) throw Object.assign(new Error("Gateway timeout"), { status: 504 });
    return original(args);
  };
  assert.equal(
    await readText(f.github, context.repo, "CHANGELOG.md", dev, async (ms) => delays.push(ms)),
    history,
  );
  assert.deepEqual(delays, [1000, 2000]);
  for (const status of [400, 401, 403, 404, 422, 500, 502, 503, 504]) {
    reads = 0;
    f.github.rest.repos.getContent = async () => {
      reads++;
      throw Object.assign(new Error("Read failed"), { status });
    };
    await assert.rejects(
      readText(f.github, context.repo, "CHANGELOG.md", dev, async () => {}),
      /Read failed/,
    );
    assert.equal(reads, status >= 500 ? 4 : 1);
  }
});

test("stable and beta transforms update all desktop version files, are idempotent, and reject missing metadata", () => {
  assert.equal(VERSION_PATHS.includes("CITATION.cff"), false);
  for (const version of ["0.26.2", "0.26.2-beta.1", "0.26.2-beta.2"]) {
    const updated = versionContents(versionFiles, version);
    for (const path of VERSION_PATHS) assert.ok(updated[path].includes(version), path);
    assert.deepEqual(versionContents(updated, version), updated);
  }
  assert.throws(() => versionContents(versionFiles, "nightly"), /invalid version/);
  assert.throws(
    () => versionContents({ ...versionFiles, "src-tauri/Cargo.lock": "missing" }, "0.26.2"),
    /locate version/,
  );
});

test("release plans use authoritative heads and last promoted dev SHA across squash releases", async () => {
  const f = fixture();
  const plan = await planDevelopment(f);
  assert.equal(plan.main, main);
  assert.equal(plan.dev, dev);
  assert.equal(plan.version, "0.26.2");
  assert.equal(f.calls[0].compare.basehead, `${baseline}...${dev}`);
  assert.ok(plan.history.endsWith("- Historical notes.\n"));
  f.files[SOURCE_PATH] = JSON.stringify({ ...marker, sourceSha: dev, baseSha: baseline });
  f.github.rest.repos.compareCommitsWithBasehead = async (args) => {
    assert.equal(args.basehead, `${dev}...${dev}`);
    return { data: { status: "identical", total_commits: 0, commits: [] } };
  };
  assert.equal((await planDevelopment(f)).version, undefined);
});

test("one reviewed milestone drives both stable promotion and immutable Beta snapshots", async () => {
  for (const channel of ["stable", "beta"]) {
    const f = fixture();
    f.contents.set(
      `${dev}:${TARGET_PATH}`,
      JSON.stringify({
        schemaVersion: 1,
        baseVersion: "0.26.1",
        targetVersion: "1.0.0",
      }),
    );
    const plan = await planDevelopment(f);
    assert.equal(plan.version, "1.0.0");
    assert.match(plan.release.heading, /\[1\.0\.0\]/);
    if (channel === "stable") {
      await maintainReleasePr({ ...f, plan });
      assert.equal(JSON.parse(f.contents.get(`${generated}:${SOURCE_PATH}`)).version, "1.0.0");
      assert.equal(
        f.calls.find((call) => call.createPr).createPr.title,
        "chore(main): release 1.0.0",
      );
    } else {
      assert.equal(await prepareVerifiedBeta(f, plan), "v1.0.0-beta.1");
      assert.match(f.contents.get(`${generated}:CHANGELOG.md`), /\[1\.0\.0-beta\.1\]/);
    }
    assert.equal(f.references["heads/main"], main);
    assert.equal(f.references["heads/dev"], dev);
  }
});

test("target selection cannot lower the automatic semantic bump or silently use a changed baseline", async () => {
  const f = fixture({
    commits: [{ ...source, commit: { message: "feat!: replace a stable contract" } }],
  });
  f.files["package.json"] = JSON.stringify({ version: "1.0.0" });
  f.contents.set(
    `${dev}:${TARGET_PATH}`,
    JSON.stringify({
      schemaVersion: 1,
      baseVersion: "1.0.0",
      targetVersion: "1.1.0",
    }),
  );
  await assert.rejects(planDevelopment(f), /required semantic version bump/);
  f.contents.set(
    `${dev}:${TARGET_PATH}`,
    JSON.stringify({
      schemaVersion: 1,
      baseVersion: "0.38.0",
      targetVersion: "2.0.0",
    }),
  );
  await assert.rejects(planDevelopment(f), /baseline changed/);
  assert.equal(
    f.calls.some((call) => call.commit || call.createRef || call.updateRef),
    false,
  );
  f.contents.set(
    `${dev}:${TARGET_PATH}`,
    JSON.stringify({
      schemaVersion: 1,
      baseVersion: "0.38.0",
      targetVersion: "1.0.0",
    }),
  );
  assert.equal((await planDevelopment(f)).version, "2.0.0");
});

test("promotion policy rejects a version that differs from the source-controlled target", async () => {
  const f = fixture();
  f.contents.set(
    `${dev}:${TARGET_PATH}`,
    JSON.stringify({
      schemaVersion: 1,
      baseVersion: "0.26.1",
      targetVersion: "1.0.0",
    }),
  );
  await maintainReleasePr({ ...f, plan: await planDevelopment(f) });
  const original = JSON.parse(f.contents.get(`${generated}:${SOURCE_PATH}`));
  f.contents.set(`${generated}:${SOURCE_PATH}`, JSON.stringify({ ...original, version: "0.27.0" }));
  await assert.rejects(checkPullRequest({ ...f, number: 15 }), /reviewed target version/);
  assert.equal(f.calls.at(-1).status.state, "failure");
});

test("release highlights ignore an unchanged promoted summary and retain a newly edited one", async () => {
  const f = fixture();
  const withSummary = (summary) =>
    history.replace("## [Unreleased]\n", `## [Unreleased]\n\n${summary}\n`);
  f.contents.set(`${baseline}:CHANGELOG.md`, withSummary("- Previous release summary."));
  f.contents.set(
    `${dev}:CHANGELOG.md`,
    withSummary("- Previous release summary.").replace(/\n/g, "\r\n"),
  );
  const unchanged = await planDevelopment(f);
  assert.match(unchanged.release.notes, /Highlights\n\n- \*\*terminal:\*\* restore paste/);
  assert.doesNotMatch(unchanged.release.notes, /Previous release summary/);

  f.contents.set(`${dev}:CHANGELOG.md`, withSummary("- New release summary."));
  const edited = await planDevelopment(f);
  assert.match(edited.release.notes, /Highlights\n\n- New release summary\./);
  assert.doesNotMatch(edited.release.notes, /Previous release summary/);

  f.contents.set(`${dev}:CHANGELOG.md`, history);
  assert.match(
    (await planDevelopment(f)).release.notes,
    /Highlights\n\n- \*\*terminal:\*\* restore paste/,
  );
});

test("migration waits for main metadata, and an identical source creates no release", async () => {
  const f = fixture({ commits: [] });
  assert.equal((await planDevelopment(f)).version, undefined);
  delete f.files[SOURCE_PATH];
  assert.equal((await planDevelopment(f)).version, undefined);
});

test("non-product-only changes do not create a stable promotion", async () => {
  for (const filename of [
    "docs/en-us/development/release/releases.md",
    "scripts/release/publishing/releases.mjs",
    ".github/workflows/ci.yml",
    "src-tauri/src/mounts/negotiation/tests.rs",
  ]) {
    const f = fixture();
    f.github.rest.repos.compareCommitsWithBasehead = async () => ({
      data: {
        status: "ahead",
        total_commits: 1,
        commits: [source],
        files: [{ filename, status: "modified" }],
      },
    });
    assert.equal((await planDevelopment(f)).version, undefined, filename);
  }
});

test("QA tools alone skip promotion but product changes and moves still count", async () => {
  const f = fixture();
  const files = [
    { filename: "docs/en-us/development/acceptance/installer-acceptance.md", status: "modified" },
    { filename: "scripts/qa/macos-upgrade/driver.m", status: "modified" },
  ];
  f.github.rest.repos.compareCommitsWithBasehead = async () => ({
    data: { status: "ahead", total_commits: 1, commits: [source], files },
  });
  assert.equal((await planDevelopment(f)).version, undefined);
  files.push({ filename: "src/terminal.ts", status: "modified" });
  assert.equal((await planDevelopment(f)).version, "0.26.2");
  files.pop();
  files.push({
    filename: "scripts/qa/terminal.ts",
    previous_filename: "src/terminal.ts",
    status: "renamed",
  });
  assert.equal((await planDevelopment(f)).version, "0.26.2");
});

test("refuses to discard main changes outside generated metadata", async () => {
  const f = fixture();
  f.files[SOURCE_PATH] = JSON.stringify({ ...marker, baseSha: baseline });
  f.github.rest.git.getTree = async ({ tree_sha }) => ({
    data: {
      tree: [{ type: "blob", mode: "100644", path: "app.ts", sha: tree_sha }],
      truncated: false,
    },
  });
  await assert.rejects(planDevelopment(f), /merge main into dev/);
  f.github.rest.git.getTree = async () => ({ data: { tree: [], truncated: true } });
  await assert.rejects(planDevelopment(f), /truncated/);
});

test("allows non-versioned release metadata to differ from the promoted dev source", async () => {
  for (const path of ["CITATION.cff", ".release-please-manifest.json"]) {
    const f = fixture();
    f.files[SOURCE_PATH] = JSON.stringify({ ...marker, baseSha: baseline });
    f.github.rest.git.getTree = async ({ tree_sha }) => ({
      data: {
        truncated: false,
        tree: [{ type: "blob", mode: "100644", path, sha: tree_sha }],
      },
    });
    assert.equal((await planDevelopment(f)).version, "0.26.2", path);
  }
});

test("hotfix protection permits main changes already incorporated into dev", async () => {
  const f = fixture();
  f.files[SOURCE_PATH] = JSON.stringify({ ...marker, baseSha: baseline });
  f.github.rest.git.getTree = async ({ tree_sha }) => ({
    data: {
      truncated: false,
      tree: [
        {
          type: "blob",
          mode: "100644",
          path: "app.ts",
          sha: tree_sha === baseline ? baseline : main,
        },
      ],
    },
  });
  assert.equal((await planDevelopment(f)).version, "0.26.2");
});

test("helper migration permits historical version-only changes but retains main hotfix protection", async () => {
  for (const path of ["native-helpers/Cargo.toml", "native-helpers/Cargo.lock"]) {
    const f = fixture();
    f.files[SOURCE_PATH] = JSON.stringify({ ...marker, baseSha: baseline });
    const prefix = path.endsWith(".lock") ? "[[package]]" : "[package]";
    const before = `${prefix}\nname = "tunnelde-agent"\nversion = "0.26.1"\n`;
    f.contents.set(`${baseline}:${path}`, before);
    f.contents.set(`${main}:${path}`, before.replace("0.26.1", "0.30.3"));
    f.github.rest.git.getTree = async ({ tree_sha }) => ({
      data: {
        truncated: false,
        tree: tree_sha === dev ? [] : [{ path, type: "blob", mode: "100644", sha: tree_sha }],
      },
    });
    assert.equal((await planDevelopment(f)).version, "0.26.2");
    f.contents.set(`${main}:${path}`, before.replace("0.26.1", "0.30.3") + "changed = true\n");
    await assert.rejects(planDevelopment(f), /merge main into dev/);
  }
});

test("Beta reruns reuse their immutable tag rather than creating another commit", async () => {
  const tag = "v0.26.2-beta.1";
  const f = fixture({
    refs: { [`tags/${tag}`]: generated },
    releases: [{ tag_name: tag, target_commitish: generated, prerelease: true, draft: true }],
  });
  const plan = await planDevelopment(f);
  assert.equal(await prepareBeta({ ...f, plan }), tag);
  assert.equal(
    f.calls.some((call) => call.commit),
    false,
  );
});

test("promotion tree retains both main and original dev history without modifying either branch", async () => {
  const f = fixture();
  const plan = await planDevelopment(f);
  assert.deepEqual(await maintainReleasePr({ ...f, plan }), { number: 15, sha: generated });
  const tree = f.calls.find((call) => call.tree).tree;
  assert.equal(tree.base_tree, dev);
  const notes = tree.tree.find((entry) => entry.path === "CHANGELOG.md").content;
  assert.ok(notes.includes("## [0.26.2]"));
  assert.ok(notes.endsWith("## [0.26.1] - 2026-11-03\n\n- Historical notes.\n"));
  assert.deepEqual(f.calls.find((call) => call.commit).commit.parents, [main, dev]);
  assert.deepEqual(JSON.parse(f.contents.get(`${generated}:${SOURCE_PATH}`)), {
    sourceSha: dev,
    baseSha: main,
    version: "0.26.2",
    history: "merge",
  });
  assert.equal(f.references["heads/main"], main);
  assert.equal(f.references["heads/dev"], dev);
  assert.equal(f.calls.find((call) => call.createPr).createPr.base, "main");
  assert.equal(f.calls.find((call) => call.createPr).createPr.draft, true);
  assert.equal(f.calls.at(-1).status.state, "success");
  assert.equal(
    f.calls.some((call) => call.dispatch),
    false,
  );
});

test("moving main/dev during preparation never mutates a branch or dispatches checks", async () => {
  const f = fixture({ moved: true });
  const plan = await planDevelopment(f);
  await assert.rejects(maintainReleasePr({ ...f, plan }), /dev moved/);
  assert.equal(
    f.calls.some((call) => call.createRef || call.updateRef || call.createPr || call.dispatch),
    false,
  );
});
