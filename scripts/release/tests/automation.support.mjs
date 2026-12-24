import { readFileSync } from "node:fs";
import { RELEASE_BRANCH, SOURCE_PATH } from "../automation.mjs";
import { prepareBeta, selectBeta } from "../publishing/snapshots.mjs";
import { VERSION_PATHS, versionContents } from "../version.mjs";

const sha = (letter) => letter.repeat(40);

export async function prepareVerifiedBeta(f, plan) {
  const expected = await selectBeta({ ...f, plan });
  if (!expected) return "";
  if (expected.existingSha) return prepareBeta({ ...f, plan, expected });
  return prepareBeta({ ...f, plan, expected, verifiedSha: plan.dev });
}

const main = sha("a"),
  dev = sha("b"),
  baseline = sha("c"),
  generated = sha("d"),
  oldHead = sha("e");
const context = {
  repo: { owner: "TunneldeDev", repo: "Tunnelde" },
  runId: 123,
  serverUrl: "https://github.com",
};
const repo = { full_name: "TunneldeDev/Tunnelde" };
const history =
  "# Changelog\n\n## [Unreleased]\n\n## [0.26.1] - 2026-11-03\n\n- Historical notes.\n";
const source = {
  sha: dev,
  commit: { message: "fix(terminal): restore paste" },
  author: { login: "author" },
};
const versionFiles = versionContents(
  Object.fromEntries(
    VERSION_PATHS.map((path) => [
      path,
      readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"),
    ]),
  ),
  "0.26.1",
);
const marker = { sourceSha: baseline, baseSha: null, version: "0.26.1" };

function fixture({
  refs = {},
  releases = [],
  commits = [source],
  messages = {},
  prCommits,
  pr,
  gitCommits = {},
  moved = false,
} = {}) {
  const calls = [];
  const contents = new Map();
  const references = { "heads/main": main, "heads/dev": dev, ...refs };
  const files = { ...versionFiles, "CHANGELOG.md": history, [SOURCE_PATH]: JSON.stringify(marker) };
  const pull = {
    commits: pr?.head.ref === RELEASE_BRANCH ? 2 : 1,
    ...(pr || {
      number: 15,
      title: "fix: restore paste",
      state: "open",
      head: { ref: "fix/paste", sha: oldHead, repo },
      base: { ref: "dev", sha: baseline, repo },
    }),
  };
  let comparisons = 0;
  const github = {
    paginate: (method, args) => method(args),
    graphql: async (query, variables) => {
      calls.push({ graphql: { query, variables } });
    },
    rest: {
      git: {
        listMatchingRefs: async ({ ref }) => ({
          data: Object.entries(references)
            .filter(([name]) => name.startsWith(ref))
            .map(([name, value]) => ({
              ref: `refs/${name}`,
              object: { type: "commit", sha: value },
            })),
        }),
        getRef: async ({ ref }) => {
          const value = references[ref];
          if (!value) throw Object.assign(new Error("Not found"), { status: 404 });
          return {
            data: {
              object: {
                type: "commit",
                sha: moved && comparisons && ref === "heads/dev" ? sha("f") : value,
              },
            },
          };
        },
        getCommit: async ({ commit_sha }) => ({
          data: gitCommits[commit_sha] ?? {
            tree: { sha: commit_sha },
            parents: (commit_sha === generated ? [main, dev] : [main]).map((sha) => ({ sha })),
            message: messages[commit_sha] ?? `chore: Nightly\n\nRelease-source: ${dev}`,
          },
        }),
        getTree: async () => ({
          data: {
            truncated: false,
            tree: [{ path: "app.ts", mode: "100644", type: "blob", sha: baseline }],
          },
        }),
        createTree: async (args) => {
          calls.push({ tree: args });
          return { data: { sha: generated } };
        },
        createCommit: async (args) => {
          calls.push({ commit: args });
          gitCommits[generated] = {
            tree: { sha: args.tree },
            parents: args.parents.map((sha) => ({ sha })),
            message: args.message,
          };
          for (const entry of calls.findLast((call) => call.tree).tree.tree)
            contents.set(`${generated}:${entry.path}`, entry.content);
          return { data: { sha: generated } };
        },
        createRef: async (args) => {
          calls.push({ createRef: args });
          references[args.ref.replace(/^refs\//, "")] = args.sha;
        },
        updateRef: async (args) => {
          calls.push({ updateRef: args });
          references[args.ref] = args.sha;
        },
      },
      repos: {
        getContent: async ({ path, ref }) => {
          const text = contents.get(`${ref}:${path}`) ?? files[path];
          if (text === undefined) throw Object.assign(new Error("Not found"), { status: 404 });
          return {
            data: {
              type: "file",
              encoding: "base64",
              content: Buffer.from(text).toString("base64"),
            },
          };
        },
        compareCommitsWithBasehead: async (args) => {
          calls.push({ compare: args });
          comparisons++;
          return {
            data: {
              status: commits.length ? "ahead" : "identical",
              total_commits: commits.length,
              commits: globalThis.structuredClone(commits),
              files: [{ filename: "src-tauri/src/app.rs", status: "modified" }],
            },
          };
        },
        listPullRequestsAssociatedWithCommit: async () => [],
        listReleases: async () => releases,
        createCommitStatus: async (args) => {
          calls.push({ status: args });
        },
        createRelease: async (args) => {
          calls.push({ createRelease: args });
          return { data: { id: 42 } };
        },
        updateRelease: async (args) => {
          calls.push({ publish: args });
        },
        deleteRelease: async (args) => {
          calls.push({ deleteRelease: args });
        },
      },
      pulls: {
        listCommits: async () =>
          prCommits ??
          (pull.head.ref === RELEASE_BRANCH
            ? [source, { sha: generated, commit: { message: "chore(main): release 0.26.2" } }]
            : [{ ...source, sha: references[`heads/${pull.head.ref}`] || pull.head.sha }]),
        list: async () => (pr ? [pr] : []),
        get: async () => ({
          data: {
            ...pull,
            head: { ...pull.head, sha: references[`heads/${pull.head.ref}`] || pull.head.sha },
          },
        }),
        create: async (args) => {
          calls.push({ createPr: args });
          pull.head.ref = args.head;
          pull.base.ref = args.base;
          pull.commits = 2;
          return { data: { number: 15 } };
        },
        update: async (args) => {
          calls.push({ updatePr: args });
        },
      },
      actions: {
        createWorkflowDispatch: async (args) => {
          calls.push({ dispatch: args });
        },
      },
    },
  };
  return { github, context, calls, files, contents, references, gitCommits, releases };
}

export {
  baseline,
  context,
  dev,
  fixture,
  generated,
  history,
  main,
  marker,
  oldHead,
  repo,
  sha,
  source,
  versionFiles,
};

export function publicationFixture(tag, options = {}) {
  return fixture({
    refs: { [`tags/${tag}`]: generated, ...options.refs },
    releases: [
      {
        id: 1,
        tag_name: tag,
        target_commitish: generated,
        draft: true,
        prerelease: tag.includes("-"),
      },
      ...(options.releases || []),
    ],
    gitCommits: {
      [generated]: { parents: [{ sha: dev }], message: `Release-source: ${dev}` },
      [baseline]: {
        parents: [{ sha: dev }],
        message: `Release-source: ${baseline}`,
      },
    },
  });
}
