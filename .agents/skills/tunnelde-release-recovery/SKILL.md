---
name: tunnelde-release-recovery
description: Resume an interrupted Tunnelde publication using its reserved immutable version tag and retained assets.
---

# Recover publication

Inspect the failed job, version tag, recorded commit, branch ancestry, draft and already
published assets. Check [version policy](../../../docs/en-us/development/release/versioning.md)
and the [recovery procedure](../../../docs/en-us/development/release/releases.md#failed-builds-and-recovery).
Stop if the release is public or the source identity cannot be established.

When authorized to resume publication, use **Publish version** with the original tag for a
missing draft or **Release** with `existing_tag` for a staged draft. Select only the failed
platform when appropriate. Preserve successful draft assets and the original tag. Recovery
can publish automatically.

Verify the complete set of packages, signatures and updater metadata against that tag.
Check channel and latest status, especially when recovering an older version. Return the
run identity, immutable source, results and any outstanding platform acceptance.
