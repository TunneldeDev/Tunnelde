---
name: tunnelde-development
description: Select independent workflows for Tunnelde repository tasks and find the product contracts that govern a change.
---

# Select Tunnelde workflows

Read the [development conventions](../../../docs/en-us/development/working-agreements.md)
before planning changes. Use the [contract map](references/contracts.md) for ownership,
compatibility and lifecycle requirements. Each workflow below can be used directly.
Select only the requested outcomes and pass the relevant diff or evidence between them.

| Outcome | Workflow |
| --- | --- |
| Add a capability | [Feature development](../tunnelde-feature-development/SKILL.md) |
| Restore supported behavior | [Bug fix](../tunnelde-bug-fix/SKILL.md) |
| Preserve behavior while reorganizing code | [Refactoring](../tunnelde-refactoring/SKILL.md) |
| Assess a change and report findings | [Code review](../tunnelde-code-review/SKILL.md) |
| Run checks and establish acceptance | [Verification](../tunnelde-verification/SKILL.md) |
| Change a project requirement or its evidence | [Rule maintenance](../tunnelde-rule-maintenance/SKILL.md) |
| Extend, split or retire workflow guidance | [Skill maintenance](../tunnelde-skill-maintenance/SKILL.md) |
| Record an isolated local change | [Commit](../tunnelde-commit/SKILL.md) |
| Push a branch or submit a contribution | [PR delivery](../tunnelde-pr-delivery/SKILL.md) |
| Investigate or follow a CI run | [CI](../tunnelde-ci/SKILL.md) |
| Merge an ordinary contribution into dev | [PR merge](../tunnelde-pr-merge/SKILL.md) |
| Prepare a public Beta snapshot | [Beta](../tunnelde-beta/SKILL.md) |
| Promote a reviewed dev snapshot to stable | [Stable promotion](../tunnelde-release/SKILL.md) |
| Resume an interrupted publication | [Release recovery](../tunnelde-release-recovery/SKILL.md) |

For example, a local regression fix combines bug fixing with verification. A request
to review a PR can stop at findings. A request to publish a fix for review adds a commit
and PR delivery. Opening a PR carries no authority to merge or release.
