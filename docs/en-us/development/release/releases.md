# Release operations

[简体中文](../../../zh-cn/development/release/releases.md)

## Branches and normal workflow

`dev` is the default branch and contribution target. `main` is stable. Both require PRs,
resolved review conversations and the required CI and policy checks for their workflow stage. Dev requires linear history. Squash merge
ordinary work into `dev`, or rebase merge to preserve meaningful individual commits; only the
generated release promotion targets `main`, where **Create a merge commit** is the only allowed method.

1. A `dev` push checks repository hygiene, refreshes affected Linux caches and runs **Development**. Automation resolves the actual `dev` and `main`
   refs and collects changes after the last promoted dev commit recorded on main in
   `.github/release-source.json`. Dev does not need to contain main's release commits.
2. One generated `release/dev-to-main` PR is created as a draft and refreshed without spending
   PR CI on every dev push. Its tree is dev's content
   plus synchronized versions, the source marker, and the new changelog section. The final
   preparation commit has current main and dev as its two parents. This retains every original
   dev commit and SHA while remaining up to date with strict branch protection. The branch can be
   rebuilt with a forced update; dev, main and existing tags are never force updated. If an
   existing generated PR is ready, automation converts it back to draft before replacing its
   head. Only the maintainer marks the final reviewed head **Ready for review**; that transition
   starts the exact-head PR CI matrix. Do not mark a draft ready while dev is still producing
   release-bound changes.
3. Use **Prepare Beta → Run workflow** on `dev` to select an unpublished snapshot. For a new
   milestone, CI tests the selected `dev` commit on Linux and Windows and cross-compiles both
   macOS targets on Linux. Linux also compiles the macOS Rust test harnesses but cannot execute
   Mach-O tests. Native macOS Keychain and signing checks run during release packaging. After
   success, recheck both branch tips and the proposed tag, synchronize the four version files
   and CHANGELOG in a separate commit, then allocate the immutable `vX.Y.Z-beta.N` tag.
   A failed preflight consumes no number. An existing draft resumes with its original tag.
4. **Publish version** listens to `push.tags: ["v*"]`. Stable tags publish stable releases; Beta
   tags publish prereleases. Direct tag pushes must already have matching version manifests and
   release notes and belong to the correct branch history. Lightweight and annotated tags work.
   Tags created by `GITHUB_TOKEN` do not trigger push workflows, so automation explicitly dispatches
   this same publisher with the exact tag. Repeating an already public tag skips rebuilding it.
5. When the development batch is complete, mark the generated release PR **Ready for review**.
   Review the version and changelog, wait for its exact-head full CI, then **Create a merge commit** into main.
   **Stable release** checks the reviewed parents and tree, then tags the merge without repeating CI.
   **Publish version** builds Windows, Linux, Apple Silicon and Intel macOS packages.
6. Every build first shares one staging draft. Only after all desktop artifacts, signatures and
   `latest.json` pass verification does it become public. Titles are the complete version tag,
   e.g. `v0.28.0-beta.3` or `v0.27.1`. Beta releases always use `prerelease: true` and
   `make_latest: false`. Stable uses `/releases/latest/`; an older recovered stable version cannot
   move that pointer backwards. Historical releases and immutable tags are retained.
7. After preparing a stable tag, refresh development automation for work accumulated since the
   promotion. No new changes means no duplicate release PR.
8. After a public desktop release, the publisher sends a `desktop-release` repository dispatch to
   `TunneldeDev/Tunnelde-web` with the exact tag commit. Configure the optional
   `WEBSITE_DISPATCH_TOKEN` repository secret on `TunneldeDev/Tunnelde` with a fine-grained token
   limited to **Contents: write** on `TunneldeDev/Tunnelde-web`. If the secret is absent, the
   release remains successful and the website's scheduled reconciliation remains the fallback.

<a id="rule-release-promotion"></a>

> !rule-id `release-promotion`
>
> Bind stable releases to reviewed promotion metadata, merge ancestry and the exact immutable tag.
>
> - !check [release-tests](../../../../scripts/release/tests/automation.lifecycle.publishing.test.mjs)
>   - !case `main migration skips publication and stable preparation requires reviewed promotion metadata`
>   - !case `stable releases tag the exact reviewed merge while retaining the original dev ancestry`
>   - !case `stable merge validation refuses squash, rebase, unreviewed content and broken ancestry`
> - !check [release-tests](../../../../scripts/release/tests/automation.publication.test.mjs)
>   - !case `direct tag publication validates all manifests, notes and branch ancestry`
>   - !case `required checks stay bound to Actions and main protection has no bypass`

<a id="rule-release-pr-policy"></a>

> !rule-id `release-pr-policy`
>
> Reject incomplete or stale exact-head commit lists and validate conventional titles and every retained subject.
>
> - !check [release-tests](../../../../scripts/release/tests/automation.lifecycle.pull-requests.test.mjs)
>   - !case `contributions target dev, and invalid titles fail on the actual head`
>   - !case `PR policy validates all retained subjects while allowing commit bodies and trailers`
>   - !case `PR policy rejects truncated, changed and duplicate commit history`
>   - !case `consistent but stale snapshots never approve a different generated head`

## Local development builds

Nightly publication is disabled. There is no scheduled or manually dispatched Nightly workflow,
and the shared publisher rejects Nightly tags, including attempts to resume historical drafts.
Use `pnpm build:local` to test development changes without creating public tags or releases.
Historical Nightly version metadata remains readable for compatibility.

## Versions and changelog

`feat` increases minor. Other development changes, including docs, CI and tests, increase patch.
Breaking changes marked with `!` or a `BREAKING CHANGE:` footer increase minor before 1.0,
and major after 1.0. Release commits are omitted from summaries. A batch uses its highest bump.
Only product changes create a stable promotion. A batch containing solely tests, docs, CI or
release-tooling changes does not create a release PR or stable version.
Explicit Beta versions use the same next stable base with a unique sequence suffix.
The suffix is **`beta.N`, where N is 1 through 9**. Do not publish `beta.10`
or higher. For example, `0.28.0-beta.1`, `0.28.0-beta.2`, then stable `0.28.0`;
the first Beta for the next target is `0.28.1-beta.1`. Before a tenth milestone
would be needed, review and publish the stable promotion PR. If the release is
not ready, fix it and use local builds for intermediate testing; automation stops
rather than publishing an unreviewed stable release or recycling a number.

Allocation reads tags rather than workflow run counters or display titles.
Failed builds reserve their number. Retrying the same permitted source/tag
reuses its draft, including beta.9. Historical formats remain readable and
reserve their original sequence, but cannot be newly published or recovered
outside the current policy. New target versions restart at beta.1.

Updates compare semantic versions across all pages and include stable releases
in the Beta channel. Users on historical `0.28.0-beta.10` or `.11` can therefore
update to `0.28.0` without a compatibility build. Do not rename a release or tag
while keeping binaries with a different embedded version. Exceptional cleanup
or reissue requires explicit authorization, a metadata/tag-history backup, a
validated replacement source and fresh verified installers. Same-version
replacements require manual installation. A manual check against the official
source can offer an earlier release with explicit confirmation and the usual
signed-version and package validation.
Normal publication retains history and never moves existing tags.

The maintained version policy is available in [English](versioning.md)
and [简体中文](../../../zh-cn/development/release/versioning.md).

All four desktop version locations stay synchronized: package.json, Tauri config, and the desktop
Cargo manifest and lockfile. The former Release Please compatibility manifest is no longer retained
because repository scripts own release preparation and no active workflow consumes it.
CITATION.cff intentionally omits a version because GitHub renders citation metadata from the
default development branch, where a release version would become stale.

The changelog has bilingual categories, highlights, expandable detail, PR/commit links and
contributors. Duplicate titles retain their source references and authors. History on main is
preserved byte for byte. Optional Unreleased notes edited since the last promoted dev source
become the new release highlights. An unchanged summary is ignored, so an older cycle cannot
silently describe a newer release; without a new summary, highlights come from current changes.
Generation is deterministic for fixed inputs and date, requires no AI service, and happens in
the PR before main is changed. PR bodies stay short and link to that exact changelog SHA.

Do not edit `release/dev-to-main`; put fixes and version policy changes through dev. Automation
checks actual refs again before updating a generated branch, so old PR base snapshots cannot
hide new changes. It refuses to overwrite main changes outside generated release metadata;
merge such hotfixes into dev through a reviewed PR before promoting again.

## Explicit release targets

A reviewed milestone can select a higher stable target, such as the first 1.0,
by adding `.github/release-target.json` through a normal PR to `dev`:

```json
{ "schemaVersion": 1, "baseVersion": "0.38.0", "targetVersion": "1.0.0" }
```

The baseline must equal the currently promoted stable version. The target must
be canonical stable SemVer, newer than the baseline and no lower than the
automatic bump for the current changes. A changed baseline fails preparation
until the declaration is reviewed again. Once the target or a higher stable
version is promoted, the declaration has no effect; subsequent cycles return
to automatic versioning. It may then be removed or replaced in a later PR.

Beta preparation and stable PR generation share this target. The promotion
policy checks it against the declaration at the pinned dev source, so editing
generated version metadata cannot substitute a different milestone. It does
not publish a build, bypass CI, or stabilize experimental APIs. Use the finite
[core contract boundary](../architecture/core-contracts.md) and final package/upgrade acceptance
to decide readiness before merging the stable promotion.

Stable preparation and publication do not require a published Beta or a separate
Release acceptance marker. Review the generated promotion PR, its exact-head CI
and final package/upgrade evidence before merging it to `main`.

## macOS signing and Keychain continuity

macOS releases require one persistent code signing certificate for both architectures and all
channels. Ad-hoc signatures change the application's designated requirement with each build,
so Keychain cannot carry **Always Allow** across an update. The updater's Minisign key does
not establish a macOS application identity.

Configure repository Actions secrets `APPLE_CERTIFICATE` (Base64 of the certificate and private
key exported as password-protected PKCS#12), `APPLE_CERTIFICATE_PASSWORD`,
`APPLE_SIGNING_IDENTITY` (the certificate's common name) and `MACOS_SIGNING_CERTIFICATE_SHA1`
(the 40 hexadecimal digits of its SHA-1 certificate fingerprint). The fingerprint is used by
macOS's native code requirement language to pin the certificate, not to hash update packages.
Keep the same certificate and bundle identifier across stable and Beta builds. Back up the
private key securely; never generate a new certificate in each release job.

A persistent private self-signed code signing certificate supports Keychain continuity without
a Developer ID account. It does not provide Apple notarization or Gatekeeper approval. Do not
ask users to trust a certificate root or allow every application to read their Keychain. A
Developer ID Application certificate can also be used with the same pinned-signer verification.
The first transition from ad-hoc signing, a certificate replacement/expiry, or an explicit user
revocation can still require authorization for existing credential entries.

The release workflow fails before building if signing secrets are missing. The workflow imports the
certificate into a temporary build Keychain and removes it even after a failed build. Both bundles must pass native strict integrity,
architecture, bundle identifier and pinned-certificate checks before publication. Partial Linux
or Windows draft recovery does not require the macOS credentials. Local development builds
remain independent of release credentials.

The macOS release packaging job runs a fixture that uses only a random temporary Keychain and synthetic credentials. It rebuilds
an executable, verifies that the same signer retains access with interaction disabled, then
checks that an ad-hoc replacement loses access. It restores the original Keychain search list
and deletes its own fixture; it never reads application or login-Keychain credentials.

<a id="rule-signed-release-build"></a>

> !rule-id `signed-release-build`
>
> Verify macOS archives against the pinned product identifier and persistent signer.
>
> - !check [release-tests](../../../../scripts/release/tests/macos-signing.test.mjs)
>   - !case `release signing requires a persistent certificate and its pinned fingerprint`
>   - !case `bundle verification requires the pinned signer and identifier, even if signature integrity passes`
>   - !case `both macOS release architectures receive the persistent certificate without ad-hoc fallback`

<a id="rule-release-acceptance"></a>

> !rule-id `release-acceptance`
>
> Review the exact promotion head and accept the signed public package and real installed upgrades before the applicable release.
>
> !manual-reason A simulated or locally rebuilt artifact cannot certify behavior and user prompts on real public packages, signing identities and OS versions.
>
> !manual-acceptance Match the artifacts to the release tag and exact CI head, then record the documented platform install, OTA/rollback and launch observations before claiming acceptance.

## Credentials and protection

Use the short-lived repository `GITHUB_TOKEN`. Enable **Settings → Actions → General → Workflow
permissions → Allow GitHub Actions to create and approve pull requests**. No PAT, App secret,
organization-wide access or Ruleset bypass is needed. Each workflow declares its permissions.
Automation creates PRs but does not approve them or merge them.

Automation writes the PR policy status to the actual head. Generated release PRs stay in draft;
draft heads do not run the application CI matrix. Marking the final reviewed head **Ready for
review** triggers `ready_for_review`, and the PR CI checks that exact SHA. GitHub may still hold
a bot-created PR's run for approval (`action_required`). After reviewing the generated diff and
exact head SHA, a maintainer approves that run from the PR's **Checks** tab or its Actions page.
Wait for that PR run's required checks before merging. Approving a workflow run authorizes its
code to execute; it is separate from approving or merging the PR.

Development reports the PR number and prepared SHA in its workflow notice. It does not
approve its own PR run or dispatch another full CI matrix. A separate manual CI run does
not unblock an approval-held PR run. If a dev update replaces the release head, review and
approve the new head's run; an old successful run is insufficient. The privileged policy
workflow executes only the trusted target branch's policy code; it never checks out
contribution code. Required checks remain bound to Actions.

`.github/main-ruleset.json` and `.github/dev-ruleset.json` are the tracked protection definitions.
Both block deletion and force pushes, require PRs and all seven checks, and have no bypass actors.
The merge-method settings are tracked in `.github/repository-settings.json`: squash, rebase and
merge commits are enabled at repository level. The dev Ruleset allows squash/rebase and retains
linear history; main allows merge commits only. Main permits merge history to preserve exact dev
commits. Both merge and squash default to the PR title/body as their commit message. Apply settings
and Ruleset changes via repository settings or the API; editing JSON alone does not apply them.

PR policy validates the title and every commit subject as Conventional Commits. This applies
to both contribution merge methods, so switching to rebase cannot silently introduce messages
that bypass semantic versioning. It checks the complete commit list against the current PR head
and rejects incomplete history (including PRs beyond GitHub's 250-commit listing limit).
The policy retries inconsistent API snapshots with bounded backoff after ref updates, while
still rejecting incomplete history once retries are exhausted. Generated PR checks must
match the exact prepared head; recovery rechecks policy without duplicating CI, even if
the PR already exists.
Immutable source-file reads also retry transient GitHub server errors (500/502/503/504), with
at most four attempts and 1/2/4-second backoff. Permanent permission or validation errors fail immediately.
The generated release PR remains draft while its source is moving and retains all development commits and one preparation commit. Policy checks
both preparation parents against the recorded main/dev refs and rejects changes outside release
metadata. Legacy single-parent preparations are regenerated even if their source marker is current.
Stable publication rejects squash/rebase of a history-preserving preparation and any merged tree
that differs from the reviewed tree. The privileged policy workflow reads only commit metadata
and trusted base-branch code, never executes contribution code.

`pnpm install` installs a Husky `commit-msg` hook that runs the same subject validator locally.
`--no-verify` skips only that local hook and does not change PR policy.

Release collection reads the actual retained commit messages after either merge method, taking
the highest semantic bump across the batch. Rebased commits are associated with their merged
PR even when their SHA is not the PR's final merge SHA. CHANGELOG retains their individual
titles, PR/commit links, original commit authors, PR authors and recognized coauthor trailers.

Keep temporary plans, notes and local artifacts in ignored `.tmp/` directories.
Do not track their contents. Store durable documentation in the appropriate
responsibility group.

<a id="rule-repository-hygiene"></a>

> !rule-id `repository-hygiene`
>
> Reject tracked local build artifacts, user paths and unapproved private key material.
>
> - !check [tracked-tree](../../../../scripts/ci/repository/check-tree.sh)

## Failed builds and recovery

An interrupted build leaves its draft and immutable tag. Dispatch **Release** with that original
`existing_tag` from a branch containing the current workflow.
It rebuilds the tagged source, shares the same draft across builders, validates every asset, and
publishes automatically. Already public releases are rejected by the build preparation step;
recovery never replaces public installers. Never move an existing tag or reuse an abandoned version.

Publication checks the tag's immutable commit, channel and branch ancestry. Advancing dev during
a build does not invalidate the selected snapshot or strand its complete draft. A source removed
from branch history is rejected. Historical Beta publication cannot overwrite stable or
newer-version installers; an old stable recovery explicitly keeps the newer stable as latest.

**Publish version → Run workflow → tag** also validates and creates a missing draft for an existing
version tag. **Release → existing_tag** resumes an already staged draft. Both retain the original
source; neither changes tags or rebuilds public packages. Development concurrency serializes only
release-PR maintenance; Beta and version publication have independent workflow groups.

If only one platform failed, dispatch **Release → Run workflow** with the same
`existing_tag` and change `platform` from `all` to the failed platform. If the shared
macOS packaging job failed before uploading either architecture, select `macos-all`
to rebuild both Mac packages and retain the Windows and Linux assets. Recovery
uses the current workflow's dependency installer and recovery tooling, while the
application is built from the immutable tag. Successful draft assets from other
platforms are retained. Complete desktop assets, signatures and updater metadata
are still verified before publication. Linux uses the same bounded source fallback
as CI, retains APT signature verification, and restores the runner's source configuration.

If GitHub cannot assign an Apple Silicon runner, enable `use_intel_macos_runner` when
resuming the draft with **Release**. This switches the signing job to a hosted Intel
Mac. The selected package architectures, native Keychain tests and signing checks
stay the same.

Compiler timings remain optional Actions artifacts, never public desktop
release downloads. The plugin marketplace repository has its own independent release process.

The shared Rust action uses the runner's rustup and system Bash.
CI, release builds and build measurements install stable Rust with the requested components and
targets before restoring the cache. If setup fails, the runner's rustup retries the same installation
after 10, 20, 30 and 60 seconds. A missing rustup or exhausted retries fail the job. Release recovery
uses the setup action from the workflow commit so older application tags can use the same retries.

Each optional Rust cache restore has a three-minute limit and a two-minute download timeout
per segment. If a dependency restore fails or times out, disposable hosted runners
discard the affected target directory and Cargo registry/Git cache before compiling from source.
Source files, other Rust workspaces and installed toolchains are retained. Recovery of older
release tags loads this cleanup tool from the workflow source, while building the immutable tag.
Manual **Release** recovery also offers `use_rust_cache: false` to compile from source during
a cache service outage without changing the source tag or cache namespace.

PRs read Rust caches. Only `dev` and `main` save them. Each host's default test job writes the
shared dependency cache. Each Rust job restores incremental compilation data
for its OS, architecture, compiler, profile, suite and lockfile. Daily keys can reuse the latest
compatible entry. An incomplete incremental restore discards only `target/debug/incremental`.
Release builds keep their own per-target dependency caches.

Web runs two Vitest shards in parallel with static checks, browser QA and the production build.
Native-only PRs run the frontend build once on Linux. Cargo tests use Tauri's development URL.
Linux runs debugger checks alongside the default Rust tests and contracts. Windows runs
default, CLI and debugger suites in parallel. On macOS these suites run sequentially on
one hosted runner and share the default job's Cargo cache. This reduces contention for
hosted Macs. A failing suite fails the job. The default suite compiles the library
tests once and reuses the Cargo-reported executable for platform filters and isolated credential
tests. Required summaries check all selected suites and fail if change selection fails.

Public Windows installer, Windows OTA and packaged CLI acceptance run only on manual dispatch. The macOS environment probe
compilation check runs on macOS during PR review.

Keep private LAN proxy addresses in local development settings; hosted
runners need their own reachable network route.

## In-app channels, sources and OTA

The manual `macos-public-ota.yml` acceptance workflow runs an explicit pair of
unmodified public stable packages in a disposable hosted Mac account. If the update
fails, its artifact records the installed executable hash, bundle version and signature
result independently of target discovery. It also captures exact-path/UID process
observations, bounded application log tails and matching recent crash reports.
These observations neither relax the ownership checks used for GUI actions and
cleanup nor replace the original failure. Missing diagnostic data is reported separately.
No harness action manually relaunches the target to satisfy automatic restart.
The driver refuses local and self-hosted execution; never point it at a user's installation.

Updates live inside **Settings → Updates**. The status-bar notification, tray action and
command palette all lead to that same section; they do not create a separate update page.
Checks default to once daily, with every-startup and weekly options. Checking never
downloads or installs a package automatically. Release notes are included in `latest.json`
and displayed in a collapsed Markdown section.

- **Stable** uses the latest public stable manifest and excludes prereleases.
- **Public beta (Beta)** selects the greatest published stable/Beta version with `latest.json`.
- Nightly publication is disabled and is not an in-app update channel. Legacy Nightly preferences migrate
  to Stable. Stable/Beta discovery excludes daily snapshots.
- Discovery follows GitHub release pagination and compares SemVer rather than titles or list order.
  Drafts, incomplete releases and mismatched prerelease flags are excluded. A source outage is an
  error rather than an up-to-date result. API discovery is bounded to ten pages.
- If the GitHub API is rate limited or unavailable, Beta checks use GitHub's public Atom
  feed of recent published releases through the same configured proxy. This fallback covers recent
  entries, not the full release history. It compares SemVer and verifies each selected tag against
  its `latest.json`; stale entries whose manifest returns 404 are skipped. Network errors and invalid
  manifests still fail the check. It never disables HTTPS, version checks or package signatures.
  Timeout, connection and API quota failures have distinct messages.
- Switching back to Stable does not install an earlier release. Manual checks can offer the
  latest official release as a rollback, with separate confirmation. Custom sources and the
  bounded public Beta fallback can only offer upgrades. All source/channel changes invalidate
  a previous selection and cannot occur during an installation.

Fresh installations always default to Stable, including Beta builds. Public beta
requires an explicit selection; development snapshots are not offered. Existing Stable/Beta
preferences are retained, while legacy Nightly preferences migrate to Stable.

The official source is **GitHub**. There is no bundled third-party mirror. A **custom HTTPS
source** can serve standard Tauri manifests at a template such as
`https://updates.example.com/{channel}/latest.json`. The placeholder must occur exactly
once in the path, expanding to `stable` or `beta`. Credentials, query strings and fragments
are rejected. A Beta check queries stable/Beta concurrently and chooses the newest eligible
version. An unavailable channel can return HTTP 204.
The requested endpoints must otherwise be reachable. This is a manifest service, not a generic GitHub proxy prefix.

Mirror operators copy verified `latest.json` and the corresponding signed updater packages
only after publication. Preserve version, signatures and release notes; replace package
URLs with their HTTPS mirror locations. Publishing manifests atomically avoids half-built
updates. Mirror data never replaces the application's embedded verification key. The
application-update proxy in Network settings applies to source discovery, manifests and
package downloads; the custom source itself is not a proxy setting.

`requireSignedVersion` also binds the announced version to the signed package. A mirror
cannot replay an older signed installer under a newer manifest version. Legacy packages
without a version in their trusted signature comment must be updated manually.

The existing release pipeline already produces **signed full-package OTA updates** for
Windows and AppImage installations. Installation retains the exact package chosen by the
check, verifies its signature and restarts the app. Checks and installs share an exclusive
operation guard, and progress events are throttled to avoid flooding the UI. This is not
binary delta patching: extra differential formats are unnecessary for the current updater.
Unsigned macOS and Linux system packages can still check their selected channel and open
the corresponding release for manual installation. Development builds do not self-update.

<a id="rule-updater-channel"></a>

> !rule-id `updater-channel`
>
> Expose only Stable and Beta, and discard a superseded update history response.
>
> - !check [web-tests](../../../../tests/features/settings/updates/UpdateSettings.test.tsx)
>   - !case `offers only Stable and Beta channels and persists the selection`
>   - !case `localizes failure details and hides them when the selected channel changes`
> - !check [web-tests](../../../../tests/features/settings/components/ReleaseHistoryPanel.test.tsx)
>   - !case `discards a late response from a previously selected channel`
