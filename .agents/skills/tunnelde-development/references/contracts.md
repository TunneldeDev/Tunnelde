# Find the owning contract

Use the repository responsibility groups to place changes and the architecture to understand
startup and resource ownership. The development index links the remaining domain contracts.
Follow the corresponding Chinese document when updating requirements in both languages.
[Repository responsibility groups](../../../../docs/en-us/development/architecture/repository-layout.md),
[architecture](../../../../docs/en-us/development/architecture/architecture.md),
[development index](../../../../docs/en-us/development/README.md)

## Route by the changed behavior

| Change                                                      | Start with these contracts                                                                                                                                                                                                                                                                                                                                     | Trace the implementation                                                                                                                                       |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Controls, forms, panels, or workspace presentation          | [UI controls](../../../../docs/en-us/development/architecture/ui-controls.md), [panel layouts](../../../../docs/en-us/development/architecture/panel-layout.md), [UI surface catalog](../../../../docs/en-us/development/architecture/ui-surface-catalog.md)                                                                                                   | Shared controls in `src/components/ui`, layout composition in `src/components/layout`, panel ownership in `src/lib/panels`, and the feature's view and store   |
| Native services, credentials, or cross-entry-point behavior | [Core contracts](../../../../docs/en-us/development/architecture/core-contracts.md), [errors and diagnostics](../../../../docs/en-us/development/architecture/errors-and-diagnostics.md)                                                                                                                                                                       | Frontend wrappers in `src/lib/api`, Tauri commands in `src-tauri/src/commands`, and the service or native domain that owns the operation                       |
| Plugins, public APIs, or local automation                   | [Plugin API](../../../../docs/en-us/development/plugins/runtime/api.md), [API coverage](../../../../docs/en-us/development/plugins/runtime/api-coverage.md), [local API compatibility](../../../../docs/en-us/development/automation/local-api-compatibility.md), [local API and CLI](../../../../docs/en-us/development/automation/local-api.md)              | Plugin runtime and API domains in `src-tauri/src/plugins`, automation in `src-tauri/src/automation`, public schemas, and producer/consumer compatibility tests |
| Settings, profiles, storage, or user habit persistence      | [Preferences](../../../../docs/en-us/development/plugins/storage/preferences.md), [profile mutations](../../../../docs/en-us/development/plugins/storage/profile-mutations.md), [storage recovery](../../../../docs/en-us/development/plugins/storage/storage-recovery.md), [user habits](../../../../docs/en-us/development/architecture/user-habits.md)      | Settings services, database migrations, storage ownership, frontend stores, and the tracked inputs under `scripts/contracts`                                   |
| Files, saves, transfers, or background work                 | [File resources](../../../../docs/en-us/development/architecture/file-resources.md), [native saves](../../../../docs/en-us/development/architecture/native-file-saves.md), [background tasks](../../../../docs/en-us/development/automation/background-tasks.md), [runtime resources](../../../../docs/en-us/development/plugins/runtime/runtime-resources.md) | File and task services, SSH channels, plugin runtime generations, and feature runtime adapters                                                                 |
| Development rules, CI, generators, or repository layout     | [Development conventions](../../../../docs/en-us/development/working-agreements.md), [rule fields](../../../../scripts/contracts/development/README.md), [repository layout](../../../../docs/en-us/development/architecture/repository-layout.md)                                                                                                             | Existing gates under `scripts/ci`, their colocated Node tests, generators under `scripts/contracts`, and required CI wiring                                    |

## Check the affected boundaries

For resource-owning changes, identify who creates, shares, hides, moves, cancels, closes,
and restores the resource. Exercise the affected transitions, including partial setup failure,
late completion, and stale window or runtime generations. Preserve the existing resource owner
when changing a view's presentation or lifetime.

For persisted writes, inspect revision checks, concurrent updates, retry behavior, and recovery
after interruption. Trace credentials through authorization, storage, cleanup, errors, and logs.
Use the domain's existing consent and ownership rules when an operation crosses a process,
plugin, window, or SSH boundary.

For public contracts, inspect the request, result, error, permission, and lifetime definitions,
the historical fixture, and actual producer/consumer tests. Preserve the immutable compatibility
fixtures under `tests/fixtures`. Evaluate additive changes against the domain's compatibility
policy and use its versioned or experimental surfaces where required. Read the domain-specific
plugin contract from the development index before extending discovery or an API method.

Frontend tests mirror their production owner under `tests`. Node gate and acceptance tests
stay with their scripts. Rust tests follow the owning module's existing organization.

## Maintain development rules and evidence

Use the Markdown field format when changing a documented rule.
[Markdown fields](../../../../scripts/contracts/development/README.md)

1. Update the requirement in its English and Chinese development sources, including the
   stable anchor and matching `!rule-id` definitions when the rule has an explicit definition.
2. Maintain declared `!check` and exact active `!case` bindings once in the English definition.
   The Chinese definition uses `!evidence` to link to the English definition. Verify that the
   registered runner actually selects the check and blocks the appropriate CI job.
3. When recording manual acceptance, keep `!manual-reason` and `!manual-acceptance` together
   in English. Explain what requires human or external evidence and the observable criterion
   for accepting it. Documentation-only rules are supported, and evidence fields are optional.
4. Inspect the enforcing assertion against a representative violation. A useful regression
   test should detect the documented broken behavior through the responsible boundary.
5. Run `pnpm generate`, `pnpm check:dev-rules`, the enforcing tests, and the applicable checks
   in the verification reference. Ordinary explanatory sections enter the index automatically.

Review the meaning of both language versions and the strength of the assertions. Generated
section digests establish source consistency. Keep temporary plans, screenshots, and handoff
notes in `.tmp/` as described in the development conventions.
