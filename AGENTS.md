# Tunnelde development instructions

Read the [development conventions](docs/en-us/development/working-agreements.md#first-rule-enforce-development-rules-in-code) before planning repository changes. Use automated checks for product behavior, security, compatibility and stable structural invariants. Keep general contribution and editorial guidance in documentation. Review the scope and maintenance cost before adding a CI gate.

Use the [development workflow index](.agents/skills/tunnelde-development/SKILL.md) to select independent skills for the requested outcomes. Read the relevant [domain contracts](.agents/skills/tunnelde-development/references/contracts.md). For changes, follow [verification](.agents/skills/tunnelde-verification/SKILL.md) and run `pnpm check` and the applicable Rust or release tests. Use [skill maintenance](.agents/skills/tunnelde-skill-maintenance/SKILL.md) when extending the workflows. Keep development policy out of user-facing READMEs.
