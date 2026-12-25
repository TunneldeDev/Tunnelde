---
name: tunnelde-ci
description: Monitor or diagnose Tunnelde CI for a specific PR revision and distinguish pending, skipped, failed and passing checks.
---

# Follow CI for a revision

Record the PR base, head SHA, draft state and workflow run IDs. Compare the selected jobs
in [CI](../../../.github/workflows/ci.yml) with the [branch requirements](../../../docs/en-us/development/release/releases.md).
Drafts skip detailed checks. For ready PRs to `dev`, verify the selected Linux suites,
the macOS cross-compilation summary and the Windows native summary when selected. Ready PRs
to `main` require all suites. macOS test executables are compiled on Linux and cannot run
there. Native signing and Keychain checks run in release packaging, while real macOS OTA and
packaged CLI acceptance remains manual. A manual run cannot replace those PR checks.
Check the Ready event and the required summaries for the current revision.

For a failure, open the first failing job and step behind the summary. Preserve the assertion
and distinguish a product regression from a missing prerequisite or runner failure. Reproduce
the smallest relevant [check](../tunnelde-verification/SKILL.md). When repairs are requested,
fix the cause, retest and track the replacement revision. Retry a transient failure when the
evidence supports a retry. Avoid repeating an unchanged failing run indefinitely.

Refresh results on head or base changes. When monitoring to completion, follow pending jobs
until the requested state or a concrete blocker. Return the current revision, run links,
required results and blockers. A passing run alone does not authorize a merge.
