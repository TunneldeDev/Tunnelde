---
name: tunnelde-release
description: Review or carry out a Tunnelde stable promotion from the generated release PR into main.
---

# Promote a stable release

Read [release operations](../../../docs/en-us/development/release/releases.md) and
[version policy](../../../docs/en-us/development/release/versioning.md). Check the live
main and dev refs against the generated promotion PR, parent commits, source marker,
version manifests and changelog. A published Beta is optional.

Keep the generated PR in draft while release-bound changes are landing. When authorized
to promote the final snapshot, check the Ready transition and [CI](../tunnelde-ci/SKILL.md)
on the reviewed head. Recheck after any refresh. For a review-only request stop at findings.

Use the required merge commit into main only when authorized. Follow the tag and publication
workflows. Verify the tag points at the merged commit, check desktop assets, signatures,
updater metadata and [upgrade evidence](../tunnelde-verification/SKILL.md). Report the
promotion PR, source, tag and observed platform results.
