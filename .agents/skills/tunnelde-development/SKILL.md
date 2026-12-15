---
name: tunnelde-development
description: Plan, implement, verify, and review Tunnelde repository changes, including features, regression fixes, refactors, and development-rule maintenance, using the project's contracts and acceptance evidence.
---

# Develop and verify Tunnelde changes

Read the development conventions before planning repository changes. They own the project-wide
requirements. This skill connects those requirements to task discovery, implementation,
verification, and delivery. [Development conventions](../../../docs/en-us/development/working-agreements.md)

## Load the relevant references

- For feature work, fixes, refactors, or contract review, use the task map and rule-maintenance
  guidance. Read the linked contracts for the affected domain. [Contracts](references/contracts.md)
- Before choosing tests or accepting results, identify the available commands, prerequisites,
  and native or external acceptance evidence. [Verification](references/verification.md)
- For code review, final delivery, or requested PR and release operations, read
  [review and delivery](references/review-and-delivery.md).

## Work through the change

For review-only tasks, trace the change, evaluate the implementation and evidence, and deliver findings.

1. **Establish the task and working state.** Inspect `git status --short`, the current branch,
   and relevant diffs. Identify existing user work and the requested observable outcome.
   Resolve repository facts through exploration. Ask about ambiguities that materially affect
   product behavior or acceptance. Carry the user's scope and existing authorization forward.
2. **Trace the owning path.** Follow the normal UI, IPC, plugin, or CLI entry point to its
   service, state, and resource owner. Read the affected bilingual contract and nearby tests.
   Identify compatibility consumers, lifecycle boundaries, and generated source inputs before
   deciding where the change belongs.
3. **Implement at the responsible boundary.** Reuse shared controls, types, services, and
   validation. Prefer a type or shared entry point that prevents invalid state. For a regression,
   exercise permitted behavior and a representative violation through the owning layer.
   Place source and tests according to the repository responsibility groups, keeping modules
   within the existing 600-line source limit.
4. **Synchronize contracts and generated content.** Update affected English and Chinese
   development documents, UI surface descriptions, and application translations. For rule
   changes, follow the evidence procedure in the contracts reference. Edit tracked generator
   inputs and rebuild ignored outputs with `pnpm generate`.
5. **Verify and resolve failures.** Run focused enforcing tests, then `pnpm check` and the
   applicable Rust, compatibility, build, or release checks from the verification reference.
   Investigate failures against the changed behavior and working-tree baseline, fix in-scope
   defects, and rerun the affected checks. Record environment blockers and acceptance gaps.
6. **Review and deliver.** Compare the final diff and observed behavior with the requested
   outcome. Use the review and delivery reference to inspect evidence and report completed
   changes, actual checks, limitations, and material assumptions. Perform requested repository
   operations within the user's authorization and the documented branch workflow.

Use automated checks for product behavior, security, compatibility, and stable structural
invariants. Review a proposed CI gate's technical rationale, false positives, and maintenance
cost. General contribution and editorial guidance belongs in the development documents.
