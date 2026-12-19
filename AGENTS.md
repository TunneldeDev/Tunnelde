# Tunnelde development instructions

Read the [development conventions](docs/en-us/development/working-agreements.md#first-rule-enforce-development-rules-in-code) before planning repository changes. Use automated checks for product behavior, security, compatibility and stable structural invariants. Keep general contribution and editorial guidance in documentation. Review the scope and maintenance cost before adding a CI gate.

For feature development, regression fixes, refactors, rule maintenance, or review, use the repository skill at [.agents/skills/tunnelde-development/SKILL.md](.agents/skills/tunnelde-development/SKILL.md). Load its contract, verification, and review/delivery references as the task requires, and follow the relevant linked development contracts. Use `pnpm check` and the applicable Rust or release tests. Do not put development policy in a user-facing README.
