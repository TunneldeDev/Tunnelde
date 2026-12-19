# Development and UX conventions

## First rule: enforce development rules in code

Use types, shared entry points and validation to enforce product invariants. Add automated checks when they verify behavior, security, compatibility or a structural requirement with a stable technical rationale. Reuse effective tests and cover representative inputs. Keep contribution advice and editorial preferences in development guidance. Review general applicability and document wording during code review. Avoid CI gates that freeze incidental filenames, prose wording, formatting or counts. Checks should assert behavior or a stable contract.

When a rule changes, update both language sources and the `!rule-id` definitions beside the relevant prose. Use the [Markdown fields](../../../scripts/contracts/development/README.md) to maintain `!check` and `!case` bindings once in English; the Chinese definition links to that evidence with `!evidence`. Run `pnpm generate`, `pnpm check:dev-rules` and the enforcing tests. A rule may be documentation-only. When recording manual acceptance, explain the review criterion. Automated evidence is optional, and any declared checks must resolve to active tests or scripts. The gate validates explicit rule definitions, bilingual sources, rule links and CI wiring. Ordinary sections are indexed automatically. Review prose semantics and test assertions in the PR; generated section digests establish source consistency.

`pnpm check:file-size` enforces a 600-line limit for source, test and stylesheet files. Split oversized files into cohesive modules rather than raising the limit or exempting individual files.

<a id="rule-source-line-limit"></a>

> !rule-id `source-line-limit`
>
> Reject in-scope source, test and stylesheet files exceeding 600 lines with or without a final newline.
>
> - !check [file-size-gate](../../../scripts/ci/development/check-file-size.mjs)
>
> - !check [ci-tests](../../../scripts/ci/development/check-file-size.test.mjs)
>   - !case `source limit accepts 600 lines and rejects 601 even without a final newline`

<a id="rule-development-rule-enforcement"></a>

> !rule-id `development-rule-enforcement`
>
> Register bilingual rule sources and validate any declared automated or manual evidence.
>
> - !check [rule-gate](../../../scripts/ci/development/check-dev-rules.mjs)
>
> - !check [ci-tests](../../../scripts/ci/development/check-dev-rules.test.mjs)
>   - !case `accepts ordinary sections and rejects malformed rule definitions`
>   - !case `rejects cases outside the CI test target and steps that cannot block both branches`
>   - !case `manual coverage must state why and specify observable acceptance`
>   - !case `requires corresponding sources in both languages`
>   - !case `the real repository gate runs, including required CI wiring`
>
> - !check [ci-tests](../../../scripts/ci/development/development-rule-markdown.test.mjs)
>   - !case `extracts marked Markdown rules, checks and manual evidence without a section ledger`
>   - !case `keeps stable rule links valid through heading changes and section moves`
>   - !case `ignores fenced rule examples and indexes ordinary explanation sections automatically`
>   - !case `rejects duplicate definitions, missing anchors and malformed machine fields`
>   - !case `requires paired definitions, one English evidence binding and valid rule links`
>   - !case `builds a deterministic inventory independent of input enumeration order`
>
> !manual-reason CI cannot determine whether a prose assertion and its test have the same meaning.
>
> !manual-acceptance Review the violation case or type boundary and verify it rejects the actual documented violation, not just a related input.

<a id="rule-bilingual-docs"></a>

> !rule-id `bilingual-docs`
>
> Keep development locale paths and repository submission entry points paired in English and Chinese. Application translation keys and interpolation must agree across every registered locale.
>
> - !check [docs-check](../../../scripts/ci/docs/check-docs.mjs)
>
> - !check [i18n-check](../../../scripts/ci/docs/check-i18n.mjs)
>
> - !check [ci-tests](../../../scripts/ci/docs/check-i18n.test.mjs)
>   - !case `grouped translation gate resolves the repository from its script and rejects catalogue drift`
>
> - !check [repository-locales](../../../scripts/ci/repository/check-repository-locales.mjs)
>
> - !check [ci-tests](../../../scripts/ci/repository/check-repository-locales.test.mjs)
>   - !case `accepts structurally equivalent English and Simplified Chinese entry points`
>   - !case `rejects missing and orphaned Chinese issue forms`
>   - !case `rejects structural drift, required-field changes and dropdown choice drift`
>   - !case `rejects English-only text in localized issue forms`
>   - !case `requires bilingual contact links, PR guidance, stale messages and root policies`
>   - !case `the real repository gate passes`
>
> !manual-reason Matching paths, structures and language presence do not establish semantic equivalence across languages.
>
> !manual-acceptance Compare the changed repository entry points in English and Chinese and UI messages in every affected application language, including limits and conditions.

### Application languages

The application supports English, Simplified Chinese, Traditional Chinese, Japanese,
Korean, German, French, Spanish, Brazilian Portuguese and Russian. `src/i18n/locales.json`
owns the supported IDs and native names used by settings, frontend resolution, native
validation, debugger inputs and experimental public preference schemas. The frozen local
v1 adapter retains its original language contract. Keep complete UI and native
tray/consent catalogues for every registered ID. Documentation stays English and Chinese.

Each application catalogue includes navigation-depth labels and JSON editor save,
conflict, reload and review messages with the current save and close behavior.

System language matching follows OS preference order and skips unsupported or malformed
entries. Chinese script subtags take precedence over region subtags. Hant and TW/HK/MO
select Traditional Chinese, Hans and other Chinese regions select Simplified Chinese.
Other supported language families select their registered regional variant. An exhausted
list falls back to English. Explicit settings retain their registered locale.

<a id="rule-application-locales"></a>

> !rule-id `application-locales`
>
> Share the application locale registry across UI/native/preferences/debugger boundaries. Require nonempty catalogues, matching keys/interpolation and locale-specific plural forms, and ordered system language matching.
>
> - !check [i18n-check](../../../scripts/ci/docs/check-i18n.mjs)
>
> - !check [ci-tests](../../../scripts/ci/docs/check-i18n.test.mjs)
>   - !case `validates nonempty keys, interpolation and locale-specific plural forms`
>   - !case `public language schema expands the shared application registry`
>
> - !check [web-tests](../../../tests/lib/prefs/appearance.test.ts)
>   - !case `matches Chinese scripts before regions and preserves regional writing systems`
>   - !case `matches registered language families in OS preference order`
>   - !case `prefers every explicit registered language`
>   - !case `defaults to English without a usable language`
>
> - !check [web-tests](../../../tests/i18n/applicationLocales.test.ts)
>   - !case `bundles and exposes every registered locale through settings and i18next`
>   - !case `provides navigation depth and JSON editor messages directly in every application catalogue`
>
> - !check [rust-tests](../../../src-tauri/src/platform/locale/tests.rs)
>   - !case `native_language_validation_and_schema_share_the_registry`
>
> - !check [rust-tests](../../../src-tauri/src/platform/locale/messages.rs)
>   - !case `native_catalogues_cover_every_registered_locale_and_preserve_inserted_values`
>
> - !check [rust-tests](../../../src-tauri/src/services/settings/preferences/tests.rs)
>   - !case `every_registered_language_round_trips_through_public_preferences`
>
> - !check [debugger-tests](../../../src-tauri/src/debugger/tests.rs)
>   - !case `rejects_invalid_scene_parameters`
>
> - !check [local-api-contract](../../../scripts/ci/contracts/check-local-api-contract.mjs)
>
> - !check [rust-tests](../../../src-tauri/src/automation/domains/preferences/tests.rs)
>   - !case `expanded_application_locales_preserve_the_frozen_local_v1_contract`
>
> !manual-reason Automated catalogue checks cannot judge translation meaning or native platform layout.
>
> !manual-acceptance Review translations with speakers of each affected language, including security consent conditions, and inspect native tray/dialog layout with long labels.

Follow the [repository responsibility groups](architecture/repository-layout.md) when placing source, tests, documentation and automation. The layout gate and recursive Node-test runner enforce the declared ownership.

### Generated files

Generated files use the `<filename>.gen.<suffix>` convention and stay out of Git. Keep their source inputs and generators tracked, and regenerate outputs through `pnpm generate`.

These conventions apply to built-in features and plugin contributions. Keep this
page durable; put temporary plans, screenshots and handoff notes in `.tmp/`.

<a id="rule-generated-file-policy"></a>

> !rule-id `generated-file-policy`
>
> Generated outputs use the `.gen.<suffix>` naming convention and remain ignored by Git while their source inputs and generators stay tracked.
>
> - !check [generated-file-gate](../../../scripts/ci/development/check-generated-files.mjs)
>
> - !check [ci-tests](../../../scripts/ci/development/check-generated-files.test.mjs)
>   - !case `accepts ignored, untracked generated files with the standard suffix`
>   - !case `rejects generated files with inconsistent names or Git tracking`

## Product and presentation

- Every built-in filter uses the shared `SearchField`, with one field definition supplying parsing, the field menu, value completion and value-only highlighting. Selecting a menu field inserts its `@field:` prefix. Bounded values belong to that field definition and appear after the prefix during completion. High-cardinality metadata such as marketplace tags stays manually enterable or selectable from a result card and is excluded from menus and empty-input completion.

- Refine the existing design incrementally. Avoid broad visual redesigns when a
  small hierarchy, spacing or alignment fix resolves the problem.
- Reuse the shared control wrappers and theme tokens. Controls must not shrink
  their switches/icons under long labels. Use continuous-corner surfaces where
  supported and the existing platform fallback; do not invent unrelated radii.
- The default panel is the integrated workbench container, internally composed
  from reusable primitives. Business features supply one content implementation,
  not independent floating and docked variants. Special-purpose surfaces may use
  primitives directly, but this is not the default integration burden.
- Related actions belong together: creation beside creation; refresh and overflow
  follow. Distinguish headings, group labels, content rows and their actions.
- Responsive toolbars switch to their final layout before paint; do not animate
  control positions or sizes as windows/panels resize. Preserve controls and actions.
- Forms own width through their container and grid; fields fill their grid columns.
  Do not stack fixed `max-width` values on sibling fields. Handle resizing with
  `minmax(0, 1fr)`, `min-width: 0` and single-column breakpoints instead. See
  [Shared UI controls](architecture/ui-controls.md#form-width-and-responsive-constraints).
- In space-constrained dialogs, place ordinary explanation behind a nearby help
  icon/tooltip. Spacious settings pages may show inline secondary text. Never hide
  security consent, destructive consequences, validation errors or recovery steps
  solely in a tooltip. Keep keyboard/focus access and Escape ordering intact.
- Password visibility belongs inside the input as an eye action. Keep selection
  tools near the footer actions rather than adding an unnecessary full row.
- Native scrolling, text cursors, editor selection/undo, line numbers, consistent
  CJK/Latin monospace metrics and responsive input are core UX, not decorations.

## Ownership, resources and API coverage

- A presentation change moves a view; it must not reconnect SSH, restart plugin
  runtimes, duplicate background work or discard user drafts. Keep one resource
  owner. Hiding and stopping/disconnecting are distinct operations. Explicitly
  closing the last ordinary connection consumer follows the default-on
  disconnect-on-close preference; moving or hiding never does. Every built-in
  panel/page supports floating; only contributed plugin views may opt out.
- Reuse the shared layout/pointer primitives. Preview geometry at most once per
  frame, persist on release, and roll back interrupted gestures. Batch related
  split changes in one owner transaction; do not remount content to resize it.
- Built-in capabilities should have discoverable, permission-checked plugin APIs
  rather than ad-hoc private integrations. Discovery does not grant authority;
  freeze published contracts and add versioned/experimental surfaces separately.
- Host-managed connections and shared configuration belong to the host, not a
  single plugin's UI lifetime. Plugin messaging never grants another plugin's
  permissions or makes untrusted messages authoritative.
- Native window and runtime generations are security boundaries. Do not remove
  main-window checks or duplicate bootstrap just to make an extra WebView work.
  Cross-WebView moves need explicit ownership, cancellation and rollback.
- Do not persist or log plaintext passwords, private keys or secret view drafts in
  layouts. Retain explicit user confirmation for credential-bearing operations.

## Delivery and collaboration

- Keep changes reviewable and protect unrelated work. Isolated branches or
  worktrees can help when developing concurrent changes. Clean obsolete working
  copies only after the work is merged and no longer needed.
- Merge PRs individually after complete CI on their exact head, preserving a PR
  record and the linear development history. Update/retest remaining PRs against
  the new base. Resolve known P0/P1 failures before merging/releasing; track nonblocking
  P2 polish for subsequent versions instead of delaying usable primary flows.
  Do not bypass failed checks.
- Use the automated immutable release snapshot workflow when preparing a beta.
  Verify platform builds, release assets, signatures and updater metadata against
  the release acceptance criteria.
- Review the generated stable promotion PR, its exact-head CI and the final
  package/upgrade evidence before merging. A published Beta and separate Release
  acceptance marker are not required.
- Keep English and Chinese development guidance, UI translations and repository
  submission entry points aligned, including issue forms, contact links, PR
  guidance, contribution/security policies and automated thread messages.
  Document real limitations instead of marking partially implemented work done.

Keep the [UI/UX surface catalog](architecture/ui-surface-catalog.md) aligned with UI changes, including location, layout, actions, narrow behavior and states.

Keep important information prominent: errors/conflicts use error color, tint or border, an icon and
a reason. Color alone, tooltips and silently added controls are insufficient. Generated export
passwords require a separate save confirmation with selectable password, explicit copy, continue
and cancel; confirmation precedes file export. Import previews identify direct/dependent conflicts
and explain both blocking reasons and their resolution.

<a id="rule-host-transfer-consent"></a>

> !rule-id `host-transfer-consent`
>
> Require encrypted exports for secrets, explicitly confirm generated passwords, and surface import conflicts before applying.
>
> - !check [web-tests](../../../tests/features/hosts/HostTransferDialogs.test.tsx)
>   - !case `requires encryption for credentials but allows plain configuration export`
>   - !case `generates a password without exporting until explicitly saved`
>   - !case `cancelling password confirmation preserves the same password and requires explicit confirmation again`
>   - !case `highlights conflicting import rows and updates their explanation for copy mode`
>
> - !check [rust-tests](../../../src-tauri/src/services/hosts/transfer/files/tests.rs)
>   - !case `strict_plain_schema_rejects_credentials_and_payload_rejects_dangling_secrets`
>   - !case `secret_exports_cannot_bypass_encryption`
>   - !case `stale_cancelled_and_conflicting_imports_leave_no_keys_or_rows`



### Project-wide documentation

Project documentation records generally applicable product behavior, technical
contracts and contribution requirements with a project-wide rationale. Personal
model choices, agent assignments and session-specific delivery preferences belong
in the contributor's local configuration. Optional tooling recommendations should
be presented as suggestions with their purpose explained.

<a id="rule-project-neutral-documentation"></a>

> !rule-id `project-neutral-documentation`
>
> Keep project guidance generally applicable and identify optional tooling recommendations as suggestions.
>
> !manual-reason General applicability and the technical rationale of arbitrary prose require semantic review.
>
> !manual-acceptance Review changed guidance for a project-wide rationale and confirm that individual workflow preferences are presented only as optional recommendations.

## Fix commits and verification

Agent-assisted changes use the repository's focused workflow skills for feature development,
bug fixes, refactoring, code review, rule maintenance, skill maintenance, PR delivery, and release
operations. Select the skill for the current process and load shared contract, verification, and
delivery references as needed. The linked development documents provide product requirements
and acceptance criteria. [Development skills](../../../.agents/skills/tunnelde-development/SKILL.md)

Use one commit per independent feature or fix, including related regression tests. Maintain both
languages of the UI/UX, design conventions and surface catalog. Squash temporary fixups before
delivery, keeping unrelated fixes in separate commits.

Run type checking, lint, frontend/Rust tests, builds and translation/document checks according to
the change's risk. Check layout changes in wide/narrow panels, expanded/collapsed states and
light/dark themes. Synthetic browser scenes using production components verify layout but do not
replace native-window, real SSH, cross-platform or installer acceptance. Record checks actually
performed and their limits. Distinguish rolling-window transfer speed from average speed since the
current observation baseline, with separate remaining-time estimates. Resume resets the rolling
window but retains the observed average baseline; do not invent historical samples after restart.

Use shared button styling for peer status entries. Explicit entry-point presentation takes precedence over history; only visible floating frames may persist floating geometry. Hidden or docked layouts must not pollute coordinates. Retiring a panel includes its navigation, settings and command entries while preserving frozen external contracts.

<a id="rule-review-and-isolation"></a>

> !rule-id `review-and-isolation`
>
> Keep separate logical commits and isolate unrelated edits; only clean a branch/worktree when a human knows it is no longer needed.
>
> !manual-reason The semantic grouping of commits, severity judgments, whether work is ready for a beta and whether local or other in-progress work is still needed are human context.
>
> !manual-acceptance Review the exact PR head and commit scopes; confirm no unrelated edits, all known blocking defects resolved, reviewed exceptions tracked, and obsolete work preserved or explicitly safe to remove.

<a id="rule-transfer-throughput"></a>

> !rule-id `transfer-throughput`
>
> Exclude resumed bytes from throughput and expire stalled samples.
>
> - !check [web-tests](../../../tests/lib/files/fileNavigation.test.ts)
>   - !case `does not count resumed bytes and expires stalled throughput`
>   - !case `retains the overall baseline after the rolling window advances`
>
> - !check [web-tests](../../../tests/store/files/transfers.test.ts)
>   - !case `keeps the original average across pause/resume while resetting the rolling window`
