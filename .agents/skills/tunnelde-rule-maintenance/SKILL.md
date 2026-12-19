---
name: tunnelde-rule-maintenance
description: Change Tunnelde development conventions, structural requirements, or CI enforcement while keeping bilingual sources and evidence accurate.
---

# Maintain development rules

Use this workflow when changing project-wide development requirements, their automated
enforcement, or repository acceptance evidence.

1. Identify the concrete behavior or stable invariant the rule protects. Read the
   [development conventions](../../../docs/en-us/development/working-agreements.md),
   [rule field format](../../../scripts/contracts/development/README.md), and existing gate
   and tests before proposing enforcement.
2. Keep general contribution and editorial guidance in development documents. Add automated
   checks only for behavior, security, compatibility, or structural requirements with a stable
   technical rationale. Review false positives and maintenance cost.
3. Update the English and Chinese source documents together. Maintain stable anchors and paired
   `!rule-id` definitions when applicable. Keep each explicit `!check` and active `!case` once
   in English and link the evidence from Chinese with `!evidence`.
4. Keep `!manual-reason` and `!manual-acceptance` together in English when using manual
   evidence. State why it needs a person or external system and what demonstrates success.
   Ordinary sections are indexed automatically. Evidence is optional. For automated evidence,
   confirm the registered runner selects the test and can fail the intended CI job.
5. Test the assertion against a representative violation. Update colocated tests and required
   CI wiring when behavior changes. Do not make checks depend on incidental names, prose,
   formatting, or counts.
6. Run `pnpm generate`, `pnpm check:dev-rules`, the enforcing tests, documentation and layout
   checks, and the applicable commands from
   [verification guidance](../tunnelde-verification/SKILL.md).
7. Review semantic parity in both languages, inspect generated changes, and report the rule,
   evidence, checks, and any limitation.
