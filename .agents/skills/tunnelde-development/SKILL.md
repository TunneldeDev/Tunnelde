---
name: tunnelde-development
description: Route Tunnelde repository work to a focused workflow skill and the relevant product contracts, verification guidance, and delivery references.
---

# Route Tunnelde development work

Use one workflow skill for each distinct kind of work. When a request crosses workflows,
apply the relevant skills in sequence and keep their responsibilities clear.

- New product behavior: [feature development](../tunnelde-feature-development/SKILL.md)
- Incorrect existing behavior: [bug fixing](../tunnelde-bug-fix/SKILL.md)
- Structure changes that preserve behavior: [refactoring](../tunnelde-refactoring/SKILL.md)
- Findings-only assessment: [code review](../tunnelde-code-review/SKILL.md)
- Repository development rules, their checks, or CI enforcement: [rule maintenance](../tunnelde-rule-maintenance/SKILL.md)
- Repository skills and their workflow guidance: [skill maintenance](../tunnelde-skill-maintenance/SKILL.md)
- Commits, branches, pull requests, and merge delivery: [PR delivery](../tunnelde-pr-delivery/SKILL.md)
- Versioned builds, publication, upgrades, or release recovery: [release operations](../tunnelde-release/SKILL.md)

The project documents remain the source of truth for requirements. Load the shared references
only as needed for the selected workflow:

- [Product contracts](references/contracts.md) for ownership, compatibility, and domain rules.
- [Verification](references/verification.md) for checks and acceptance evidence.
- [Review and delivery](references/review-and-delivery.md) when inspecting changes or preparing
  a handoff.
- [Development conventions](../../../docs/en-us/development/working-agreements.md) for
  project-wide policy.
