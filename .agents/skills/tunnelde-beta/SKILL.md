---
name: tunnelde-beta
description: Prepare and verify an authorized public Tunnelde Beta snapshot from dev.
---

# Prepare a Beta

Check [version policy](../../../docs/en-us/development/release/versioning.md) and the live
dev SHA, tags and drafts. Intermediate local packages use `pnpm build:local`. A public Beta
consumes a milestone and starts publication. If an existing milestone failed, use
[recovery](../tunnelde-release-recovery/SKILL.md) with its original tag.

For an authorized Beta, follow [Prepare Beta](../../../docs/en-us/development/release/releases.md).
For a new snapshot, check all three platforms on the selected dev SHA before tag creation.
If preflight fails, confirm no number was allocated. If a tag exists, follow recovery.
Check that the selected dev source, synchronized manifests and changelog match the immutable
snapshot. Respect the sequence limit and preserve failed allocations.

Verify the actual prerelease flag, tag, desktop packages, signatures, updater metadata and
[upgrade evidence](../tunnelde-verification/SKILL.md). Report the tag, source SHA, workflow
result and any platform evidence still missing.
