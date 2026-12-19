---
name: tunnelde-skill-maintenance
description: Create or revise repository Codex skills with clear discovery, separate workflow scopes, authoritative references, and validated instructions.
---

# Maintain repository skills

Use this workflow when adding, revising, splitting, or retiring a skill under
`.agents/skills/`.

1. Identify the recurring task each skill should handle and the decisions it should improve.
   Keep each skill atomic around one workflow or capability so tasks can combine skills as
   needed. Split unrelated processes into separate skills. Use a concise router for discovery,
   and share guidance by linking to an authoritative source instead of building inheritance-like
   layers of skills.
2. Give each skill its own lowercase, hyphenated directory and `SKILL.md`. Add required
   `name` and a concise, discriminating `description` that tells an agent when the skill
   applies. Keep automatic discovery available.
3. Write only project-specific guidance that changes decisions. Link to authoritative product
   contracts and development documents rather than copying their requirements into skills.
   Keep shared routing in the repository entry skill and workflow-specific instructions in the
   corresponding skill.
4. Include the minimum useful workflow, boundaries, verification, and handoff for that skill.
   Keep unrelated guidance, generic coding advice, personal preferences, and speculative edge
   cases out. Do not add placeholders or support files without a concrete use.
5. Update the router and repository entry instructions when discovery paths change. Preserve
   neighboring skills and unrelated user work.
6. Validate each added or changed skill with the available `quick_validate.py`, inspect the
   frontmatter and links, and run the repository checks required by `AGENTS.md`, including
   `pnpm check`.
7. Read the skill as a future user would. Confirm its description routes the intended task,
   its links resolve, and its scope does not absorb a separate workflow.
