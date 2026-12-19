---
name: tunnelde-pr-merge
description: Merge an authorized ordinary Tunnelde PR into dev after current CI and review, including one-at-a-time delivery queues.
---

# Merge an ordinary contribution

Check the [branch policy](../../../docs/en-us/development/release/releases.md#branches-and-normal-workflow).
For a generated promotion to main, use [stable promotion](../tunnelde-release/SKILL.md).
For a queue, select the next authorized PR in order and respect the requested Ready sequence.

Confirm the PR is open, ready, mergeable and targets the intended base. Inspect the diff,
review conversations, blocking defects and [CI results](../tunnelde-ci/SKILL.md) for its current
head. If the base or head changes, recheck the comparison and required runs. Resolve blockers
before merging. Never bypass branch protection.

Use squash for ordinary dev work or an authorized rebase merge to retain meaningful commits.
Bind the merge to the reviewed head SHA, for example with `gh pr merge --match-head-commit`.
Confirm the merged state and resulting commit on the target branch. Update and reverify the
next change against the new base before advancing the queue. Preserve working copies until
their owners know they are no longer needed.
