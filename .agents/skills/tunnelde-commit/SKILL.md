---
name: tunnelde-commit
description: Prepare a local Tunnelde commit for one logical change and preserve unrelated working tree or index contents.
---

# Record a local change

Inspect `git status --short --branch`, both staged and unstaged diffs, and the intended
base. Isolate concurrent work in separate worktrees when needed. Keep a feature or fix
with its tests, tracked generator inputs and affected bilingual contracts. Keep ignored
generated outputs and temporary evidence in their designated locations.

Compare the selected paths with the requested outcome and [verification evidence](../tunnelde-verification/SKILL.md).
Stage only the intended changes. Check `git diff --cached --check` and inspect the actual
patch. Preserve unrelated staged content when choosing how to commit. Follow the
[contribution policy](../../../CONTRIBUTING.md) for the Conventional Commit subject.
Verify the resulting commit and remaining working state. Return the branch, SHA, scope and
test limitations. Publishing the branch is a separate decision.
