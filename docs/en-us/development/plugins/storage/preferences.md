# Public preferences

[简体中文](../../../../zh-cn/development/plugins/storage/preferences.md)

`preferences.schema`, `preferences.snapshot`, `preferences.observe` and `preferences.update` are
experimental API v1 methods. Reads require `settings.read`; writes require
`settings.write`, in addition to the ordinary plugin approval and lifecycle checks.
They do not require trusted frontend code. `settings.get/update` retain their
existing compatibility behavior and internal field names.

`general.language` accepts `system` and every application ID in `src/i18n/locales.json`. The host expands this registry into the published enum and generated public types. Native validation and debugger inputs use the same IDs. The stable local v1 adapter retains its original three language choices and rejects snapshots it cannot represent.

## Structure and ownership

The new contract has eleven groups: `general`, `appearance`, `workspace`,
`terminal`, `files`, `transfers`, `editor`, `monitoring`, `shortcuts`, `network`
and `updates`. Discover exact field names, enums and limits with
`preferences.schema`. Snapshot results contain `version: 1`, an opaque `revision`,
detached `values`, and the current platform's `defaults` in these same groups.
Group names and public fields are explicitly mapped; internal storage is not the
wire contract. Do not derive public types from the application's `Settings` type.

External client executable paths are machine-local settings stored in dedicated
SQLite keys. They are excluded from portable preferences, settings JSON, host exports,
Profiles and plugin APIs. The closed connection-client settings action uses the native
file chooser and installer confirmation through the main Settings owner.

Provider selection, update-check timestamps, skipped releases, credentials and
storage migration are excluded. Network profiles contain proxy identities and
usernames but never passwords; this API grants no keychain access. Schema bounds
describe structure, while host semantics also check proxy references, shortcuts,
theme identities and update-source configuration. Character limits count Unicode
scalar values; `x-maxBytes` is an additional UTF-8 byte limit.

Snapshots, observations and Profile activation review share four bounded blocking
readers with local CLI snapshots. Waiting for settings serialization or the
database does not block async runtime threads. Workers retain their slot until
they exit, even after cancellation; exhaustion returns `preferences.read.busy`.
Cancellation is checked after acquiring each lock. Runtime authorization is
rechecked outside the database lock after waiting and before returning; revocation
can reject a completed read, but does not interrupt a started SQLite query.
Cancelled reads return `preferences.read.cancelled`; worker failures use
`preferences.read.unavailable`. The ordered write/commit boundary is unchanged.

Settings writes use a separate pool of four retained blocking workers, shared
by native preferences, local CLI updates, plugin writes, Profile activation and
update-check metadata. One worker owns settings serialization through validation,
durable commit, in-memory publication and native effects. Waiting for the database
does not block async runtime threads. A cancelled waiter retains its slot until
it exits; cancellation is rechecked after locks and inside the transaction before
commit admission. Once admitted, the worker completes commit and publication even
if its caller stops waiting. Cancellation does not undo an admitted write; if a
response is lost, read the current snapshot before deciding what to do next.
Native/plugin capacity, cancellation and worker failures use
`settings.operation.busy/cancelled/unavailable`; the stable local adapter keeps
its existing `operation_rejected` and `internal` mappings. Native Profile snapshots
share writer admission to preserve their ordering with activation. These changes
do not interrupt started SQLite statements or make native effects transactional.
Proxy credential operations remain separate from the settings commit, after
the ordered writer has been released.

<a id="rule-public-preference-contract"></a>

> !rule-id `public-preference-contract`
>
> Generate/check public preference data from the authoritative definitions and return stable validation errors.
>
> - !check [preferences-check](../../../../../scripts/contracts/preferences/generate.mjs)
>
> - !check [web-tests](../../../../../tests/lib/api/preferenceErrors.test.ts)
>   - !case `keeps the public field path and explains stale revisions`

## Updating a snapshot

```ts
const before = await host.call("preferences.snapshot", {});
const after = await host.call("preferences.update", {
  revision: before.revision,
  changes: {
    appearance: { theme: "dark" },
    terminal: { copyOnSelect: true },
  },
});
```

Only supplied fields change. **Each supplied field replaces its entire value**;
this includes nested maps, arrays and objects. For example, `appearance.colors: {}`
clears all regional overrides. To change one column width, send the complete
`workspace.hostList` field from the latest snapshot with that width changed.
Unknown fields, wrong types and invalid values fail without silent truncation,
clamping or normalization. `preferences.invalidValue:<public-field-path>` identifies
the field without echoing arbitrary values, map keys or credentials.

Theme packs and `appearance.colors` share the same optional color names. Besides the
workbench and terminal regions, the map supports `text`, `muted`, `faint`, `border`,
`borderStrong`, `elevated`, `raised`, `hover`, `active`, `info`, `success`, `warning`,
`error` and `updateAvailable`. Check `preferences.schema` for support on the current host.
Use lowercase six-digit hex strings such as `#0078d4` for preference writes. To restore
accent inheritance, copy the latest color map, remove `updateAvailable` and submit the
complete map with the original revision. Frozen local API and public profile v1 maps
expose only the original regions and preserve newer keys when replacing that map.

All native, legacy and new preference writers, including update-check metadata,
share one serialized commit boundary. Every successful save atomically rotates a
persistent UUID revision with the settings, even if values do not change. A stale
revision returns `preferences.staleRevision` before side effects or persistence;
read again and explicitly reconcile the intended change. Do not automatically
overwrite a new snapshot. Reverting a value does not revive an older revision.
Read-only access to an older database does not create a revision record; its first
successful settings save creates one. Revisions survive application restarts.

Authorization is checked again after waiting for another writer and immediately
before persistence. Database failure preserves the settings and revision; prepared
title-bar changes are restored. Post-commit notifications and external cleanup
are outside the database transaction. These methods do not promise rollback of
external effects, plugin-defined schemas or migrations.

## Observing changes without a settings page

Call `preferences.observe({})` for an initial snapshot. Thereafter pass its opaque
`revision` to the same method. A matching revision returns exactly
`{version: 1, revision, changed: false}` without values or defaults. Otherwise the
result contains `changed: true` and `snapshot`, with the same revision in both
envelopes. Reads use the shared writer, so a response cannot mix values and a
revision from different commits. Each call rechecks `settings.read` and runtime
authorization, including after waiting for a writer. Revision input must contain
1–128 UTF-8 bytes without control characters; null and unknown fields are rejected.

The marketplace SDK provides `createPreferencesClient(host)` from
`sdk/preferences/client.mjs`. `subscribe(receive, {signal, intervalMs?})` requires
an owner `AbortSignal`; it works without opening an application page. Its first
callback receives a detached frozen snapshot. Subsequent polls emit only after a
revision change. At most eight subscriptions per client are allowed; the interval
is 1000–60000ms (default 2000), measured after the previous read and asynchronous
callback settle. Each transport read has a 10000ms timeout. Use an authorized
transport that implements `host.call` cancellation and timeout options.

`stop()` and owner abort suppress late callbacks and cancel the pending read or
timer. `done` resolves after pending transport/callback settlement, with reason
`stopped`, `aborted` or `failed` (and `error` for failure); it does not reject.
Errors stop the subscription without retries. Cancelled work counts toward the
quota until it settles. Consumers must stop any work they start inside callbacks.
Bind the owner to view/plugin disposal and inspect `done` failures.

This observes latest state: intermediate commits can coalesce, and metadata-only
saves also rotate the global revision. It is not an audit log, durable event
cursor or per-commit delivery guarantee. No server listener is registered, no
internal settings payload is broadcast, and writes are never retried. On older
hosts, detect `preferences.observe` through `api.describe`; a missing method is
an error, not an implicit fallback to internal `settings.get`.

## Contract maintenance

Host services live under `services/settings/preferences/`, separating `contracts`,
`mapping`, `schema`, `projection`, `observation` and `update`. Each group owns a JSON schema and
mapping. RPC adapters and method discovery live under their respective
`settings/preferences` directories; they do not contain preference business rules.

Run `node scripts/contracts/preferences/generate.mjs` after changing a schema.
`--check` verifies the generated independent types under
`src/lib/extensions/contracts/preferences/data/`; the old
`src/lib/preferences/contracts/` paths are compatibility exports. CI runs this check. Marketplace SDK synchronization
mirrors those public declarations into `sdk/rpc/settings/preferences/` and schemas
into `sdk/preferences/schema.json`. Its check mode verifies host/SDK parity without
writing files. Historical RPC consumer tests remain separate from these new types.

## Preference form provider

A trusted component view may declare `provider: "preferences"`. It requires
`ui.trusted` and `settings.read`; `settings.write` is optional. Users explicitly
select the provider under interface providers. Installation never selects it.

The view receives `preferences` with immutable page metadata (`section`, `query`,
`modifiedOnly`, public field IDs/labels, save state and a page revision), optional
`Fields`, and authorized `schema()`, `read()` and `update(request)` methods.
The page revision identifies presentation; only the persistent revision returned
by `read()` can be used for updates. Calls use the existing selected plugin RPC
session, permissions and quotas. Read in an effect after mount, not during render
or a layout effect before the host commits the page. Refresh retained references
when props change. Navigation or settings changes invalidate old frames; hidden
pages cannot write. A successful update may change its own page frame and still
returns its committed snapshot. Writes are never automatically retried.

Render `Fields` at most once to compose the native controls. The host moves the
same DOM and retains field drafts through selection, restore, stop, revocation
and render failure. Omitting the slot is allowed. Search, presets, navigation,
profiles, reset actions, save state, provider selection, credential/network forms,
shortcut conflict resolution, storage migration, logs and update installation
remain host-owned. The recovery bar restores native controls. Trusted code still
shares the host context; it is not a sandbox.

Public DTOs live in `contracts/preferences/data/`; the presentation contract is
`contracts/preferences/provider.ts`. Runtime authorization adapters live in
`extensions/preferences/`, separate from native form components and the private
host-field mapping. Marketplace UI and RPC DTOs are generated from the same
public source. Custom plugin preference schemas and migration are not provided
by this presentation contract.

## Font choices and catalogue

The experimental `fonts.catalogue({})` method requires `settings.read` and returns
`{version:1,items}`. Each item contains `reference`, `name` and `monospaced`; imported
items also include `format` and `bytes`. It exposes family metadata, never filesystem
paths or font bytes. Installed fonts are scanned on demand and cached; the native
settings UI can refresh the cache. Permissions and frontend lifetime are rechecked
after the scan.

`settings.get` returns the configured native `fontSelections` object. Its
`ui`, `mono` and `editorCjk` targets are either `null`, a reference to a system
font by family, or a reference to an import by lowercase SHA-256 content ID.
Plugins with `settings.write` can replace the object through `settings.update`.
A native settings patch that updates `monoFont` without including
`fontSelections` clears its custom monospace override.

The frozen v1 `preferences.*` contract and public profile content do not include
native font references. Desktop settings profile exports include references,
not font files. Font-file import and deletion require the native settings UI.
