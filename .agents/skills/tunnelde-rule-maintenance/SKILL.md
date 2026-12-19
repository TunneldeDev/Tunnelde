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
4. For manual evidence, explain why automation cannot establish the claim and state an
   observable acceptance criterion. For automated evidence, confirm that the registered runner
   selects the test and that the intended CI job can fail.
5. Test the assertion against a representative violation. Update colocated tests and required
   CI wiring when behavior changes. Do not make checks depend on incidental names, prose,
   formatting, or counts.
6. Run `pnpm generate`, `pnpm check:dev-rules`, the enforcing tests, documentation and layout
   checks, and the applicable commands from
   [verification guidance](../tunnelde-development/references/verification.md).
7. Review semantic parity in both languages, inspect generated changes, and report the rule,
   evidence, checks, and any limitation.
