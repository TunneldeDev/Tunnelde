---
name: tunnelde-code-review
description: Review Tunnelde changes for actionable correctness, security, compatibility, lifecycle, and contract defects without making the requested changes.
---

# Review a change

Use this workflow for a findings-focused assessment. Do not implement findings unless the user
also requests fixes.

1. Read the request and relevant [development conventions](../../../docs/en-us/development/working-agreements.md),
   then inspect the exact branch, base, diff, and working-tree state.
2. Trace changed behavior through its normal callers and owners. Read relevant
   [product contracts](../tunnelde-development/references/contracts.md), including persistence,
   lifecycle, permission, compatibility, and recovery requirements when affected.
3. Evaluate tests and declared evidence against the behavior they claim to enforce. Check
   whether a representative violation would fail through the responsible boundary.
4. Report only actionable findings. For each, include severity using the repository's review
   criteria, file and line, triggering condition, and user or contract impact. Separate findings
   from questions, test gaps, and optional improvements.
5. Check both development locales and affected UI descriptions for behavior changes.
   State the checks actually run and the acceptance limits that affect confidence. If no
   actionable findings remain, say so and note any remaining verification limits.
