---
name: tunnelde-release
description: Prepare, publish, verify, or recover Tunnelde beta and stable releases using immutable source identity and platform acceptance evidence.
---

# Operate a release

Use this workflow for versioned release candidates, publication, promotion, upgrades, or
release recovery. Ordinary feature PR delivery belongs to
[PR delivery](../tunnelde-pr-delivery/SKILL.md).

1. Read [release operations](../../../docs/en-us/development/release/releases.md),
   [version policy](../../../docs/en-us/development/release/versioning.md), and the relevant
   [acceptance procedures](../../../docs/en-us/development/README.md). Confirm the target
   channel, source identity, requested publication actions, and platform scope.
2. Follow the documented immutable snapshot and promotion workflow. Verify the selected source,
   tag, generated artifacts, signatures, updater metadata, and applicable upgrade evidence.
3. For stable promotion, review the generated PR and its exact-head CI before using the
   documented promotion method. Keep Beta publication and stable promotion as distinct steps.
4. If publication is interrupted, follow the documented recovery procedure while preserving
   the original tag and source identity. Do not substitute artifacts from a different source.
5. Report the published version and immutable source, platform evidence, checks, and any
   missing acceptance. Claim completion only for the release actions and platforms actually
   verified.
