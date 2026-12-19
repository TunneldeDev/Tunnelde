---
name: tunnelde-refactoring
description: Restructure Tunnelde code while preserving product behavior, persisted data, public contracts, and resource ownership.
---

# Refactor safely

Use this workflow when the goal is internal structure or maintainability and observable
behavior is intended to remain stable.

1. Inspect the working tree and state the behavior, APIs, persisted formats, and resource
   lifetimes that must remain unchanged.
2. Read the relevant [contracts](../tunnelde-development/references/contracts.md), existing
   tests, and repository ownership guidance. Identify generated inputs and compatibility
   fixtures before moving code.
3. Confirm existing tests cover the invariants being moved. Add focused characterization tests
   where a meaningful behavior or boundary is otherwise unverified.
4. Refactor in cohesive steps at the existing ownership boundary. Preserve public types,
   migration behavior, permissions, cancellation, cleanup, and error semantics unless the task
   explicitly changes them.
5. Keep behavioral changes and unrelated cleanup out of the refactor. If the requested work
   reveals a defect or feature need, route that part through its own workflow skill.
6. Run focused tests and the relevant checks from
   [verification guidance](../tunnelde-development/references/verification.md), including
   `pnpm check` and applicable Rust or release tests.
7. Review the diff for accidental behavior changes and report preserved invariants, checks, and
   any limits.
