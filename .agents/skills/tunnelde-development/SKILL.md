---
name: tunnelde-development
description: Apply Tunnelde development rules when planning, implementing, or reviewing a repository change that adds or changes a rule, touches a documented contract, or fixes a regression. Not for end-user support.
---

# Enforce Tunnelde development rules

Use engineering constraints and automated checks for product behavior, security, compatibility and stable structural invariants. Keep general contribution and editorial guidance in documentation. Evaluate the technical rationale, false positives and maintenance cost before adding a CI gate.

1. Before planning, find the applicable [development conventions](../../../docs/en-us/development/working-agreements.md) and the affected bilingual contract. Look for existing tests or CI steps you can strengthen before creating a new suite.
2. Prefer a type, shared entry point, or validation boundary that prevents the invalid state. Use lint or contract checks for structural invariants and behavior tests for regressions. Exercise permitted behavior and a representative violation; assert the outcome at the layer that owns it, not the implementation's spelling.
3. If the rule text changes, update both locales and the relevant `!rule-id` definition beside the normative prose. For declared evidence, maintain `!check` / `!case` bindings and `!manual-reason` / `!manual-acceptance` once in the English definition; the Chinese definition links to it with `!evidence`. Follow the [Markdown field format](../../../scripts/contracts/development/README.md), inspect the behavioral evidence, then run `pnpm generate`. Ordinary sections are indexed automatically. Rules may be documentation-only. For recorded manual acceptance, state the review criterion.
4. Run `pnpm check:dev-rules`, the enforcing tests, and the relevant checks in the development conventions. Report what ran and what still requires native, external, or manual acceptance. In review, a bound test that would pass when the behavior is broken does not cover the rule.
