---
name: tunnelde-pr-delivery
description: Push a Tunnelde contribution branch or create or update its pull request for review within the requested scope.
---

# Submit a contribution

Inspect the [branch policy](../../../docs/en-us/development/release/releases.md#branches-and-normal-workflow),
remotes and target branch. Ordinary contributions target `dev`. Check the diff from the
merge base and the complete commit list. For a fork, distinguish the contributor's push
remote from the target repository. Preserve other contributors' changes on remote updates.

Push the intended branch when requested. Match an existing PR by owner, head and base before
creating one. Use the [contribution policy](../../../CONTRIBUTING.md) and PR template for
the title, observable change, actual verification and outstanding acceptance. Honor the
requested draft or review state. Check the returned PR URL, base and head SHA.

When the user requests a serial review queue, keep later PRs in draft until their turn.
The Ready transition starts PR CI. Hand the URL and current SHA to
[CI monitoring](../tunnelde-ci/SKILL.md) if requested. Stop at the requested publication
state. Submission alone does not authorize a merge.
