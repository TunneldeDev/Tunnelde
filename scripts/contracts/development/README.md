# Development-rule enforcement inventory

The [development conventions](../../../docs/en-us/development/working-agreements.md) are the source of policy. This inventory maps the policy to implementation; it is not evidence that a test proves every detail of a paragraph.

- `sections.source.json` classifies each Markdown section in both development trees and `CONTRIBUTING.md`. Sections can refer to several stable rule IDs; the same rule may appear in several sections. Use `info` only for non-normative material, with a reason. `sections.gen.json` combines those classifications with current source digests and is generated during dependency setup. It is ignored by Git.
- `rules.json` names the behavior that is actually enforced, with a required CI check or the exact active test case. Use `manual` for the part that cannot be inferred from an automated result; record the reason and what the reviewer must observe. Do not use it to waive missing automation.
- `runners.json` binds evidence to commands in existing merge-blocking jobs. Register the actual runner rather than a path mentioned in a comment. For a new enforcement mechanism, add passing and failing cases and confirm that CI invokes it.

When editing a rule, review both locale sources and the behavioral evidence, then regenerate and review the section inventory:

```sh
pnpm generate
node scripts/ci/check-dev-rules.mjs --sections docs/en-us/development/working-agreements.md docs/zh-cn/development/working-agreements.md
pnpm check:dev-rules
pnpm test:ci
```

Copy the reviewed digests and update the rule mappings in the same change. The gate validates source changes, paired rule IDs, case declarations and checked-in CI wiring. Test assertions still need review, and a passing check does not certify physical windows, real SSH/FUSE, public packages, or branch protection settings on the remote server.
