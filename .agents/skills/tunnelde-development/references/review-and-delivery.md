# Review and deliver a change

Use the development conventions for review and collaboration requirements. Carry out repository
and release actions within the user's requested scope and existing authorization.
[Development conventions](../../../../docs/en-us/development/working-agreements.md)

## Review the behavior and evidence

Compare the final diff with the requested outcome and the initial working state. Trace changed
behavior through its normal callers, including existing persisted data and compatibility
consumers when affected. Check lifecycle ownership, cancellation, concurrency, and recovery
at the responsible boundary using the contracts reference.

Read the regression assertions and any `!check` / `!case` evidence against the documented
behavior. Confirm that a representative violation reaches an assertion that fails for the
broken behavior. Inspect permitted cases and unchanged consumers relevant to the change.
Review bilingual semantics and the affected UI surface descriptions alongside the code.

For a review-only task, identify actionable defects with their file locations, triggering
conditions, and user or contract impact. Tie severity to the repository's P0/P1/P2 guidance.
State the checks and acceptance limits that affect confidence in the result.

## Prepare the handoff

Summarize the changed behavior and the result against the user's success criteria. Include
the verification commands actually run and their outcomes, material implementation decisions,
and any pending acceptance with the reason and observable criterion. Preserve unrelated user
edits while reviewing the final file list and diff.

When commits are requested, group each independent feature or fix with its regression tests
and related contract updates. Use Conventional Commit subjects under the repository's
contribution policy. Keep temporary notes and acceptance artifacts in `.tmp/`.

## Requested PR and CI operations

Follow release operations for branch protection and merge policy. Ordinary contributions
target `dev`. Use squash merge, or rebase merge to retain meaningful individual commits,
following the documented linear-history requirements.
[Release operations](../../../../docs/en-us/development/release/releases.md)

Review and wait for the required checks on the PR's current head. If the head or base changes,
refresh the comparison and required results before merging. Merge PRs individually, update
remaining work against the new base, resolve blocking defects and review conversations, and
track nonblocking follow-up work according to the development conventions.

When the task includes monitoring through completion, continue checking and resolving
recoverable in-scope failures until the requested completion condition is met or a concrete
blocker requires user input. Retain the PR head, workflow result, and final merge identity
when those are part of the deliverable. Worktree cleanup follows the existing human-context
requirement in the development conventions.

## Requested release work

Read release operations, version policy, and the applicable acceptance guide before preparing
or publishing a release. [Release operations](../../../../docs/en-us/development/release/releases.md),
[version policy](../../../../docs/en-us/development/release/versioning.md)

- Use `pnpm build:local` for local development packages.
- Prepare Beta through the immutable snapshot workflow and verify the selected source and tag.
- Review the generated stable promotion PR and its current-head CI, then use the documented
  merge-commit promotion to `main` when authorized.
- Verify platform packages, signatures, updater metadata, and the relevant upgrade evidence
  against the selected immutable tag before reporting publication complete.
- For interrupted publication, use the documented recovery workflow and preserve the original
  tag and source identity.

Use the live refs and workflow results when reporting status. Record missing platform or
package acceptance explicitly in the delivery result.
