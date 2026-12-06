# Tunnelde development instructions

**[Enforce development rules in code](docs/en-us/development/working-agreements.md#first-rule-enforce-development-rules-in-code).** When adding or changing a development rule, or fixing a violation, ship enforceable structure, a check, or a regression test in the same change whenever possible. Connect it to required CI. Documentation and prompts are not substitutes. For the genuinely manual portion, record why and what evidence a reviewer must see.

Read that section before planning repository changes. For a rule change, regression fix, or review, use the repository skill at [.agents/skills/tunnelde-development/SKILL.md](.agents/skills/tunnelde-development/SKILL.md) and follow the relevant linked development contracts. Use `pnpm check` and the applicable Rust or release tests. Do not put development policy in a user-facing README.
