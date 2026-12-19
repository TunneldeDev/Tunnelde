---
name: tunnelde-pr-delivery
description: Prepare Tunnelde commits and pull requests, follow exact-head CI, resolve blockers, and deliver a reviewed merge within the requested repository scope.
---

# Deliver a pull request

Use this workflow when the user asks to commit, push, open, update, monitor, or merge a Tunnelde
pull request.

1. Read the [development conventions](../../../docs/en-us/development/working-agreements.md)
   and [review and delivery guidance](../tunnelde-development/references/review-and-delivery.md).
   Confirm the requested base, remotes, branch, authorization, and any sequencing constraints.
2. Inspect the final diff and working tree. Keep each logical feature or fix with its relevant
   tests and contract changes. Use the repository's commit convention and preserve unrelated
   work.
3. Push only to the requested remote and create or update the requested PR. Include a concise
   user-facing summary and the checks actually run. Do not perform external actions outside the
   user's request.
4. For a requested CI-to-merge workflow, wait for required checks on the PR's exact current
   head. If the head or base changes, refresh the comparison and wait for the corresponding
   checks again. Diagnose failures, fix in-scope defects, push the fix, and repeat verification.
5. Merge only after required CI and blocking review items are resolved. Merge PRs individually,
   use the repository's documented merge method, then update and reverify remaining work against
   the new base. Follow any stricter sequencing or concurrency instructions from the user.
6. Report the PR, head identity, CI results, merge identity, and remaining limitations when
   available. Do not report pending checks or unperformed acceptance as complete.
