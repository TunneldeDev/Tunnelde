---
name: tunnelde-skill-maintenance
description: Create, split, update or retire Tunnelde repository skills when a recurring workflow or its instructions change.
---

# Extend the repository skills

Start from a real request and identify the decision a future contributor needs to make.
Check the [workflow index](../tunnelde-development/SKILL.md) for an existing owner.

## Choose the boundary

- Give one independently useful outcome to each skill. Describe the input, decisions,
  evidence and stopping point. If a step can be requested separately and has its own
  result, consider separating it. Keep steps that only make sense together in one place.
- Compose workflows through their results. For example, a review can return findings to a
  bug fix, or end there. Each skill should work without reading a chain of parent skills.
- Put shared project requirements in the [development conventions](../../../docs/en-us/development/working-agreements.md)
  or the owning domain contract. A change to a requirement or its evidence belongs to
  [rule maintenance](../tunnelde-rule-maintenance/SKILL.md). Keep personal tool settings,
  temporary decisions and one-off delivery preferences out of shared workflows.

## Make the workflow discoverable

Create `.agents/skills/tunnelde-<task>/SKILL.md` with matching lowercase, hyphenated
`name` and a concise YAML `description` that distinguishes its trigger from neighboring
skills. Include a direct link from the workflow index. Prefer relative links to the
authoritative source for shared material. When splitting or retiring a skill, move the
instructions once and update inbound links, including AGENTS.md and both development
locales if affected. Check hidden files with `git grep` and include new files in review.

## Exercise the result

Run the skill-creator validator `python <skill-creator>/scripts/quick_validate.py <skill-directory>`
for each changed skill when available. Also check names against directories, unique triggers
and relative links. Try one direct request, a neighboring request and a combined request.
Verify which skills are needed, what passes between them and where work stops. For example,
a request to extend review guidance should edit the review skill without reviewing a live PR.

Run `pnpm generate` when the indexed documentation changes and use
[verification](../tunnelde-verification/SKILL.md) for repository checks. Report routing
changes, checks and any remaining gaps. A new skill alone does not justify a CI gate.
