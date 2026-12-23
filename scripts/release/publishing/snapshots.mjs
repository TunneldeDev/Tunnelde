import { assertSources, commitTree, resolveTag } from "../github/sources.mjs";
import {
  betaSequence,
  betaVersion,
  assertPublishableTag,
  compareReleaseTags,
  releaseChannel,
  WITHDRAWN_BETA_TAGS,
} from "../metadata/channels.mjs";
import { versionContents } from "../metadata/version-files.mjs";
import { replacePendingRelease } from "../metadata/notes.mjs";
import { ensureRelease, matchingRelease } from "./releases.mjs";

function betaMilestone(tag) {
  try {
    return releaseChannel(tag) === "beta";
  } catch {
    return false;
  }
}

function snapshotNotes(plan, version) {
  return {
    ...plan.release,
    heading: plan.release.heading
      .replace(`[${plan.version}]`, `[${version}]`)
      .replace(`...v${plan.version})`, `...v${version})`),
  };
}

function sources(plan) {
  return { dev: plan.dev, main: plan.main };
}

// Read-only. Decide whether there is a new snapshot before requesting desktop runners.
export async function selectBeta({ github, context, plan }) {
  if (!plan.version) return null;
  const repo = context.repo;
  await assertSources(github, repo, sources(plan));
  // Explicit Beta preparations allocate milestones, preserving historical and withdrawn numbers.
  const { data: refs } = await github.rest.git.listMatchingRefs({
    ...repo,
    ref: `tags/v${plan.version}-beta`,
  });
  const tags = refs
    .map((ref) => ({ ...ref, tag: ref.ref.replace(/^refs\/tags\//, "") }))
    .filter(({ tag }) => betaMilestone(tag) && tag.startsWith(`v${plan.version}-beta`))
    .sort((a, b) => compareReleaseTags(b.tag, a.tag));
  const latest = tags.find(({ tag }) => !WITHDRAWN_BETA_TAGS.includes(tag));
  if (latest) {
    const existingSha = await resolveTag(github, repo, latest.tag);
    const { data: commit } = await github.rest.git.getCommit({
      ...repo,
      commit_sha: existingSha,
    });
    if (/^Release-source: ([a-f0-9]{40})$/m.exec(commit.message)?.[1] === plan.dev) {
      assertPublishableTag(latest.tag);
      const release = await matchingRelease(github, repo, latest.tag, existingSha, true);
      if (release && !release.draft) return null;
      return { ...sources(plan), tag: latest.tag, existingSha };
    }
  }
  const sequence =
    [
      ...tags.map(({ tag }) => tag),
      ...WITHDRAWN_BETA_TAGS.filter((tag) => tag.startsWith(`v${plan.version}-beta`)),
    ].reduce((highest, tag) => {
      const number = betaSequence(tag);
      return number > highest ? number : highest;
    }, 0n) + 1n;
  const version = betaVersion(plan.version, sequence);
  return { ...sources(plan), tag: `v${version}`, existingSha: null };
}

export async function prepareBeta({ github, context, plan, expected, verifiedSha }) {
  const selection = await selectBeta({ github, context, plan });
  if (
    expected &&
    (!selection ||
      ["dev", "main", "tag", "existingSha"].some((key) => expected[key] !== selection[key]))
  )
    throw new Error("Beta source or tag changed during verification. Rerun Prepare Beta.");
  if (!selection) return "";
  const { tag, existingSha } = selection;
  const body = `Development build from ${plan.dev}.\n\n${plan.release.notes}`;
  if (existingSha) {
    await assertSources(github, context.repo, sources(plan));
    return ensureRelease({ github, context, tag, sha: existingSha, body });
  }
  if (!expected || selection.dev !== verifiedSha)
    throw new Error("Incomplete CI for the selected Beta source");
  const version = tag.slice(1);
  const release = snapshotNotes(plan, version);
  const sha = await commitTree({
    github,
    repo: context.repo,
    source: plan.dev,
    parent: plan.dev,
    contents: {
      ...versionContents(plan.files, version),
      "CHANGELOG.md": replacePendingRelease(plan.history, release),
    },
    message: `chore: release ${version}\n\nRelease-source: ${plan.dev}`,
  });
  await assertSources(github, context.repo, sources(plan));
  return ensureRelease({
    github,
    context,
    tag,
    sha,
    body,
  });
}
