# Version and release policy

`dev` is the default contribution branch. `main` contains reviewed stable
releases. A generated promotion PR preserves the original development commits;
merge that PR with **Create a merge commit** after required checks pass.

## Public Beta milestones

- Use `vX.Y.Z-beta.1` through `vX.Y.Z-beta.9` only. **Never publish beta.10 or higher.**
- Each target stable version has its own sequence. After `v0.28.0`, a new
  `0.28.1` cycle starts at `v0.28.1-beta.1` (or `v0.29.0-beta.1` for a minor cycle).
- Review and publish the stable version before a tenth milestone would be
  needed. At the limit, automation stops before creating a snapshot, tag or
  draft. It does not promote incomplete work automatically.
- Use `pnpm build:local` for intermediate development testing.
  Local builds do not consume Beta milestones.
- **Prepare Beta** checks the selected development commit on all three platforms before creating a new tag.
  A failed check or a changed source stops preparation without reserving a number.
- Failed builds reserve their tag. Retry the same immutable source/tag instead
  of allocating another number. A beta.9 retry is allowed.
- Do not delete tags to reset a counter, pad numeric identifiers with zeroes,
  use compact betaNN names, or rename old binaries under a different version.

The same restrictions apply to manual tags, draft recovery and final publication.
Historical versions remain readable for comparison and update discovery, even
when their format is no longer permitted for new publication. Stable `0.28.0`
is newer than installed `0.28.0-beta.9`, `.10` and `.11`; both the Stable and
Beta update channels can offer it. Switching the channel does not downgrade an
already installed newer version.

<a id="rule-verify-release-versions"></a>

> !rule-id `verify-release-versions`
>
> Keep package and build version manifests consistent.
>
> - !check [version-check](../../../../scripts/release/version.mjs)

<a id="rule-release-recovery-authorization"></a>

> !rule-id `release-recovery-authorization`
>
> Do not delete public release history or reuse numbers without explicit authorization and verified replacement provenance.
>
> !manual-reason GitHub CI does not observe the intent or authorization for an administrator action performed outside repository automation.
>
> !manual-acceptance Obtain explicit authorization, back up metadata and tag history, verify replacement source and rebuild the exact replacement before publishing.

<a id="rule-beta-publication"></a>

> !rule-id `beta-publication`
>
> Require complete CI before allocating a new Beta in Prepare Beta. Enforce Beta sequence 1–9, immutable retries, no Nightly and no Beta promotion to Latest.
>
> - !check [release-tests](../../../../scripts/release/tests/beta-ci.test.mjs)
>   - !case `a new Beta requires successful CI for the selected dev commit before allocating a number`
>   - !case `moving either branch or the Beta sequence invalidates a completed preflight`
>   - !case `Prepare Beta gates writes on a read-only full workflow or an existing tag`
>
> - !check [release-tests](../../../../scripts/release/tests/automation.lifecycle.publishing.test.mjs)
>   - !case `Beta uses versioned manifests, its own immutable tag and does not become latest stable`
>   - !case `beta.9 can be retried but a new source cannot allocate beta.10 or recycle historical numbers`
>   - !case `all publishing entry points reject out-of-policy Beta tags before mutation`
>
> - !check [release-tests](../../../../scripts/release/tests/automation.lifecycle.test.mjs)
>   - !case `Beta reruns reuse their immutable tag rather than creating another commit`
>
> - !check [release-tests](../../../../scripts/release/tests/automation.publication.test.mjs)
>   - !case `retired Nightly tags cannot create, resume or publish releases`
>   - !case `older Beta recovery preserves newer versions and cannot change latest stable`

## Local testing and stable publication

Nightly publication is disabled. There is no scheduled or manually dispatched
Nightly workflow, and publication rejects creating, resuming or publishing Nightly
releases. Use local development builds instead. Historical Nightly versions remain
readable and comparable for compatibility with existing installations and metadata.

The checked-in version manifests on `dev` use `0.0.0` as a neutral placeholder. A
release snapshot replaces that placeholder with its target version in the immutable
tag, while `dev` itself does not carry a user-facing release version.

`pnpm build:local` embeds `X.Y.Z-debug.<hash>` in the application and installer.
It reads the stable base from the local `upstream/main` reference and uses the
current commit's abbreviated Git hash. It does not fetch. If the reference is
unavailable, it reports the checked-in version core as the fallback. Use
`pnpm build:local --base-version X.Y.Z` to select a base explicitly. For an
all-digit hash starting with zero, the suffix includes a leading `g` so it
remains a valid SemVer identifier. The command builds the current working tree
and leaves the release version files unchanged. It does not create signed
updater artifacts or allocate a release tag.

Windows local NSIS installers support replacing any existing Tunnelde release or
debug version in its registered installation directory, including equal versions
and downgrades. Every local build explicitly sets
`bundle.windows.allowDowngrades` to `true` in its temporary Tauri config, even
though Tauri currently defaults to `true`. The overlay retains the application's
identity and NSIS installation mode. In interactive setup, choose reinstall for
an equal version or continue without uninstalling for a different version to
overwrite in place. Release manifests, signing settings and updater signature
and signed-version verification keep their existing policy.

A build begins as a staging draft. It becomes public only after all four desktop
targets, signatures and `latest.json` pass verification. Beta versions are
public prereleases; only the current stable publication becomes Latest.
Update selection compares semantic versions across all fetched pages rather
than relying on GitHub's display order or string comparison.

Installers, updater packages and signatures include the version in their filenames,
for example `Tunnelde_0.29.0-beta.4_aarch64.app.tar.gz` and its `.sig` file.
The updater manifest keeps the fixed name `latest.json`; its URLs point to the
actual versioned assets. GitHub generates the Source code download entries.

Historical releases normally remain immutable. Exceptional cleanup or reissue
needs explicit authorization and a local backup of release metadata and tag
history. Validate the replacement source before deleting superseded downloads;
build fresh packages from that source and verify them before publication.
Never rename old binaries as the replacement. Reusing a version is a maintenance
exception, not a way to reset Beta allocation. Equal-version replacements require
manual installation. The updater offers a rollback only after a manual check
of the official release source and requires confirmation before installation.
Deleting a remote tag does not change the version embedded in installed software.

See [release operations](releases.md) for workflow triggers and recovery.
[简体中文](../../../zh-cn/development/release/versioning.md)

In-app updates offer only Stable and Public beta. Developer Nightly snapshots
are excluded; legacy Nightly preferences migrate to Stable.
