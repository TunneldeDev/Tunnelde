# Shared panel layouts

`src/lib/layout/types.ts` defines the serializable `PanelLayoutNode` tree. Leaves
identify panes; splits contain an ID, direction, ratio and two children. Ratios are
fractions from 0 to 1. The existing workspace serialization retains its shape.

`PanelLayout` in `src/components/ui/layout/` is a controlled renderer. Pass the
layout, `renderPane(paneId)`, `onResize(splitId, ratio)` and a translated accessible
separator label. It has no workspace, storage, file-browser or plugin dependency.
The caller owns validity, persistence, docking, tab actions and hidden-pane state.
Keep IDs and render callbacks stable to retain mounted content across resizing.

`SplitPanels` supplies the same splitter to tree layouts and two-panel feature
views. It supports row/column directions, flex/grid modes, configurable bounds,
separator size and keyboard/reset behavior. It previews geometry directly in the
DOM at most once per animation frame, then commits via `onRatioChange` on release.
Pointer cancellation, Escape, focus loss and unmount discard the preview. The
latest controlled ratio is restored, including keyboard changes made during a
pointer gesture. Pointer movement never persists preferences or rerenders children.

The workspace `PaneLayout` is a thin store adapter. File `FileSplitView` uses the
same primitive with its existing local preference adapter and 20–80% bounds.
Changing its storage key remounts that preference adapter, so one file view cannot
overwrite another view's ratio. Workspace limits remain 15–85%.

Application and plugin panels continue to enter the existing workspace docking
host, sharing placement, resizing, visibility and tab actions. This refactoring
does not promote experimental plugin workspace APIs into stable contracts.

Behavioral checks live in `tests/components/ui/layout/PanelLayout.test.tsx`,
`tests/components/layout/panes/PaneLayout.test.tsx`, `tests/features/sftp/components/FileSplitView.test.tsx` and
the workspace/sidebar docking suites. Add consumers through these shared controls
rather than implementing another pointer listener or persistence mechanism.

<a id="rule-shared-layout"></a>

> !rule-id `shared-layout`
>
> Preview splitter changes without remounting content or persisting, batch the final commit, and restore on cancellation.
>
> - !check [web-tests](../../../../tests/components/ui/layout/SplitIntersections.test.tsx)
>   - !case `previews a cross in both axes without remounting or persisting, then commits one batch`
>   - !case `updates the workspace split tree and its subscribers in one transaction`
>   - !case `restores the latest controlled ratios on cancellation rather than stale gesture origins`
>
> - !check [web-tests](../../../../tests/components/ui/layout/PanelLayout.test.tsx)
>   - !case `does not send duplicate commit callbacks for stationary splitter clicks`

## Integrated workbench panels

New tabs use the shared insertion boundary's replaceable preview default. A forwarding host opens in that preview slot. Double-clicking its tab or selecting Keep open retains it. Resource-owning sessions, file editors and materialized sidebars explicitly request retained tabs. Existing restored tabs preserve their saved preview state.

`WorkbenchPanel` is the default container for built-in and contributed sidebar
views. It composes shared chrome, movement controls, a presentation store and the
floating geometry primitive. Business code supplies content and optional
`PanelHeader` actions once; the host relocates these actions without duplicating
titles. Only special-purpose surfaces should compose the lower-level primitives
directly. Tasks, connections, output, file preview and plugin sidebars share this
implementation rather than keeping independent floating/docked shells.

`SidebarContents` retains one React owner per visited panel; `SidebarMount` moves
its existing DOM container among sidebar, workspace and floating slots. Search,
selection, disclosure and scroll survive a same-document move. Closing a panel
hides its presentation, not its SSH sessions, tasks or plugin runtime. Workspace
close retains the hidden slot. Floating placement/pinning uses generic panel
state; legacy task geometry is migrated. Live-process checkpoints restore open
floating panels, but cold startup does not open transient windows automatically.
Removing a plugin contribution drops its presentation; stopping the runtime
retains the installed view's restart placeholder while runtime scopes dispose.

This same-document mechanism is not a cross-WebView ownership protocol: do not
promise DOM/state preservation in native windows until an explicit handoff exists.

### Experimental plugin control

`extensions.describe().panelPresentations` discovers supported presentations and
methods. `workspace.panels.list` returns `{revision,windowId,panels}` metadata:
identity, availability, presentation, visibility, pinning and geometry. No feature
contents, drafts, passwords or arbitrary stores are exposed.

- `workspace.panels.observe({revision?})` returns immediately for an unfamiliar
  revision, otherwise waits for an invalidation or up to ten seconds. Revisions
  are opaque and process-local; cancellation releases subscriptions.
- `workspace.panels.setPresentation({panelId,presentation})` moves an existing
  panel to `sidebar`, `workspace` or `floating`. A file preview must already exist,
  and plugin panels must still be contributed.
- `workspace.panels.close({panelId})` hides the panel without stopping resources.

Read/list/observe require `workspace.read`; mutations require `workspace.write`.
Normal request authorization, cancellation and final runtime-generation checks
remain in place. `workspace://panels-changed` is an advisory UI invalidation with
only `{windowId}`; RPC plugins should use `observe` and reread the snapshot, not
infer state from a delivered event. Frozen `workspace.snapshot` v1 is unchanged.

<a id="rule-public-window-boundary"></a>

> !rule-id `public-window-boundary`
>
> Advertise only permission-checked native window operations; reject unsafe closes and reap cancelled window creation.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/public/tests.rs)
>   - !case `discovery_and_metadata_advertise_only_permission_checked_native_capabilities`
>   - !case `close_never_targets_coordinator_unready_active_handoffs_or_consent`
>   - !case `cancellation_reaps_both_late_construction_and_sent_but_unconsumed_creation_results`

## Intersecting separators

`SplitGeometryScope` joins layouts across retained React portals without adding a
layout wrapper. The application installs one scope around its workbench; an
isolated `SplitPanels` consumer gets a local scope automatically. Connected DOM
roots are handled separately, so a floating panel cannot resize an unrelated
workspace boundary. Geometry registration uses per-instance IDs; semantic split
IDs need only be unique within each owner/batch callback, not across independent
layout roots. A changed owner or topology cancels the old gesture.

The host measures actual separator segments to find T/cross junctions. A junction
handle moves both axes; touching collinear segments move together, while unrelated
segments are excluded. Bounds are calculated in each participant's own container,
and the tightest common displacement preserves alignment at minimum sizes.
Previews use the same frame-bound pointer primitive and never rerender pane
contents or persist each movement. Escape, cancellation, focus loss and teardown
restore current controlled ratios. Arrow keys adjust one axis, Shift reduces the
step, and Home/double-click resets the participating splits.

Provide `PanelLayout.onResizeMany` for an atomic owner update. The workbench uses
`workspace.resizeSplits` to publish both axes once. Standalone controls retain
`onRatioChange`; a gesture spanning different feature owners commits once per
owner, without pretending independent persistence adapters are one database
transaction. Plugin callers can use experimental
`workspace.resizeSplits({ratios:{splitId:ratio,...}})` with `workspace.write`:
1–32 known IDs and finite 0.1–0.9 ratios are fully validated before one mutation;
existing workspace size limits still clamp values. Frozen workspace v1 is unchanged.

<a id="rule-async-split-resize"></a>

> !rule-id `async-split-resize`
>
> Coalesce pointer previews per frame, commit final pixels on release, and roll back on lost capture.
>
> - !check [web-tests](../../../../tests/components/layout/Resizer.test.tsx)
>   - !case `commits the release position and ignores a click with no movement`
>   - !case `coalesces pointer bursts per frame and flushes the last pixel before committing`
>   - !case `rolls back when pointer capture is lost, without committing or resizing on hover afterwards`

## Native view handoff

Native windows are not a second application bootstrap. `panel_windows` registers
host-issued document identities and generation-fenced panel leases; a move is
prepare → inert destination render → acknowledgement → singleton-main commit.
A timed-out, cancelled, reloaded or retired destination never acquires authority.
Closing a satellite returns its views before native destruction. Recovery uses
bounded in-memory checkpoints, not persisted drafts or feature-store clones.

An adapter must explicitly opt into `windowViews.transferablePanel`. The current
adapters are connection details, background tasks, output and trusted keys: main publishes explicit projections;
`ConnectionModelScope` renders the same content in a satellite without hydrating
writable application stores. `usePanelViewState` opts local React fields into a
capsule; stable DOM markers preserve scroll/caret separately. A staged tree stays
inert and is promoted without remounting. Committed state changes and DOM events
schedule bounded native checkpoints. Never acknowledge a spinner/empty shell.

The private native control grammar is closed. Model publication is coordinator-
only; reads require an exact current lease or an active staged-destination offer.
Metadata/events contain no model, credential draft or document token. Satellite
application IPC is default-deny. Task, disconnect and reconnect requests are
admitted using the exact source document/lease, then claimed once by main.
Reconnect carries only the ended session ID. Main rechecks history and the saved
destination after revealing its window and owns all trust and credential prompts. Task
callbacks never leave the singleton registry; incarnation tickets fence replaced
sources without invalidating buttons on every progress frame. Queued work may be
cancelled or expire; claimed resource work retains its migration fence until main
finalizes it, even after the source reloads or the executor's local scope disposes.
Late claim replies must still be finalized; do not discard them through a generic
post-disposal read guard. Requests, results and tickets never enter metadata/events.
Status entry points focus the actual owner instead of creating a second main-window content owner.

This is incremental implementation, not a claim of complete multiwindow support.
`PanelWorkspace` composes the existing `PanelLayout`/`SplitPanels` and
`WorkbenchPanel`: document-local tabs, both split axes, floating and merging move
retained portal containers, not React/resource owners. Satellite geometry is
memory-only and cannot overwrite main-window preferences. Closing one satellite
panel returns only that view; native close returns all its views. Creating another
destination from a satellite requires an exact interactive adapter lease checked
before and after platform construction. Only its creating document may discard
an empty destination; abandoned initialized windows are also reaped. Reserve
native empty-window destruction under the ownership mutex so an incoming handoff
cannot race the platform destroy call. Frontend cancel/reload cannot release that
reservation; only native failure cleanup or actual destruction can.

Other built-ins/plugin views and native cross-window drag-and-drop still need
their adapters and platform acceptance. Other resource-specific interfaces still
require window-aware adapters. Do not
advertise those capabilities or widen gateway permissions to hide an incomplete adapter.
The public plugin workspace v1 contract remains unchanged.

### Preview resources and window handles

`createPreviewReadSource` moves read/decode/native-ticket lifetime above renderer
bodies. Displays subscribe to immutable results; subscription/unmount does not
start or close I/O. A target, provider or retry creates a new owner. Late results
after cancellation clean only their own ticket and cannot replace newer data or
close a replacement resource.

Only the coordinator document can `publishPreviewResource`. A destination uses
`openPreviewHandle` for a read-only attachment bound to its actual document and
exact lease or live staged offer. The destination never receives the raw media
ticket. Native `preview` routing validates the caller window and revalidates the
same handle after asynchronous reads. Commit promotes the staged attachment in
place. Cancellation, expiry, reload, resource replacement and ABA cannot revive
old handles. Closing a display never closes its host-owned file; late admission
replies still need cleanup. Bounded handles stay out of public metadata, plugin
APIs, the Bus and view capsules.

The docked `filePreview` adapter now uses this mechanism for explicit native
window handoff; see the acceptance scope below. The public preview v1 contract
remains unchanged.

### Background-task interface providers

Tasks retain the main window's single task registry. The selected `backgroundTasks`
provider uses native-issued display identity and target-specific permissions, not
forwarding permissions. Satellites instantiate scoped `createView` children without
replaying singleton activation. Main, staged and returned views share the state
capsule; commit waits for actual restoration/rendering. Factoryless legacy views
still reject transfer explicitly instead of silently dropping drafts.

`backgroundTasks.read` admits display; `backgroundTasks.write` admits actions.
Staged targets are read-only; stale leases, hidden replaced trees and frozen
sources cannot mutate. Submission binds the exact document, child view and lease
to the existing bounded action queue. Main resolves the task incarnation ticket
before calling its original registry callback. Tickets/callbacks never enter
public plugin APIs, capsules or metadata events. Late receipts still cancel
unclaimed work after view disposal.

Native macOS acceptance covers two main-to-satellite-to-main roundtrips, restored
drafts and satellite actions with one singleton activation. This is explicit
handoff acceptance, not physical multi-display dragging, Windows/Linux or FUSE
continuity.

### Interrupted coordinator and bounded view state

A coordinator document reload cannot prove that an already-claimed arbitrary
callback's native effects have stopped. Mark its outcome unknown, never replay
it, and keep a per-panel native quarantine independent of result TTL, source
retirement, auth unblock or panel-ID reuse. Show an alert and keep that view inert;
the user must inspect the resource and restart the application to clear this
process-local protection. Do not add an unsafe automatic retry/unlock button.

Use `PanelViewStateGroup` for repeating rows: one parent field aggregates row
states, retaining strict JSON plus the aggregate byte/node/depth limits. A long
list must not throw while rendering. Oversized captures fail before handoff,
leaving the source interactive with all drafts intact; never truncate to fit.

Document-local pointer dragging supports tab reordering, edge splits and center
docking, including the floating panel's docking grip. Retained portals follow
React ancestry rather than their physical DOM placement, so drop surfaces use
native capture listeners for the opaque document-local token. Exclude the dragged
floating surface from hit testing for that gesture and restore its original
style on release, Escape, cancellation, blur and teardown.

<a id="rule-panel-lease-fence"></a>

> !rule-id `panel-lease-fence`
>
> Transfer via prepare/ready/commit with exact document and lease fencing, and revoke stale authority on reload or interruption.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/tests.rs)
>   - !case `transfers_are_prepare_ready_commit_with_exact_document_and_lease_fences`
>   - !case `cancellation_timeout_and_destination_reload_restore_source_authority`
>   - !case `reloads_revoke_old_document_generations_without_stealing_other_window_views`
>   - !case `crashed_source_recovers_latest_prepared_state_and_crashed_destination_never_steals`
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/tests/actions_and_drag.rs)
>   - !case `reordered_checkpoints_cannot_replace_a_newer_draft_and_revision_resets_on_ownership_change`

### Native drag bridge

The common pointer driver reports a genuine release separately from Escape,
lost capture, blur and teardown. An accepted local drop cancels its native grant.
While the pointer remains held, the source renews only that already-issued,
single-use grant at a bounded interval; renewal never mints a new token or
samples a later cursor. A source that loses ownership or fails renewal cancels
the grant. Release still rechecks the exact document and lease before hit testing.
For an unaccepted release, a host-issued, short-lived, single-use grant must be
ready already: do not wait for a delayed grant and then sample a later cursor.
The exact originating document and interactive lease are checked again at native
release. The handoff must still match that lease incarnation; never substitute a
newer owner found by panel ID. No grant or document token goes into drag readiness
metadata or plugin messages.

Native hit testing selects an existing registered window, the source (no-op), or
outside all visible application windows (create a destination). Geometry/query
errors are failures, never evidence of an outside drop. macOS cursor coordinates
use the primary monitor's backing scale while window bounds use each window's
scale; normalize both to Cocoa desktop points before comparing. Windows/Linux
retain their native physical desktop coordinates. Never trust browser screenX/Y.

Synthetic pointer tests in real WebViews validate the gateway and staged handoff,
not actual OS pointer capture, all platform input paths, mixed-monitor hardware,
SSH transport continuity or complete built-in/plugin support. Those acceptance
requirements remain before exposing the complete capability or releasing it.

<a id="rule-native-drag-grant"></a>

> !rule-id `native-drag-grant`
>
> Keep drag grants exact-source, opaque, bounded and single-use; reject stale grant after reload or transfer.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/tests.rs)
>   - !case `drags_are_opaque_bounded_single_use_and_do_not_transfer_authority`
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/tests/actions_and_drag.rs)
>   - !case `pointer_drag_release_and_cancel_require_the_exact_source_and_are_single_use`
>   - !case `drag_renewal_extends_only_the_exact_live_source_grant`
>   - !case `drag_release_rechecks_blocking_actions_reload_and_transfer_incarnations`

### Output adapter and singleton readers

Output uses one coordinator `OutputSource`, not one log cursor per WebView.
Document-local consumers retain its reader; an owned or staged satellite adds
background demand so hiding the coordinator does not stop output. Releasing the
last consumer stops polling; a hidden local-only view waits until visible again.
Refreshes coalesce without overlapping reads, and clearing during an in-flight
read cannot resurrect cleared lines. Late replies after source disposal are ignored.

The satellite reuses `OutputPanel` with `OutputModelScope`. Its filter/channel,
severity, follow and wrap fields use the ephemeral capsule; scroll uses the shared
DOM marker. Runtime projection includes only display metadata, never full app
info, plugin runtime tokens, installation/data paths or settings. Closed output
refresh/clear/open-log/open-folder/copy requests go through the exact leased action
relay; the satellite cannot invoke raw log/filesystem/clipboard commands.

Bound output by the complete UTF-8 JSON rows, not UTF-16 message length. Output's
private read model has a separate 2 MiB envelope for bounded lines plus display
metadata; other read models and draft capsules retain their 1 MiB limit. No output
or copy text is sent through public metadata or invalidation events.

<a id="rule-output-and-keys-scope"></a>

> !rule-id `output-and-keys-scope`
>
> Restrict output and known-host actions to the current exact panel and bounded command grammar.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/tests/actions_and_drag.rs)
>   - !case `output_actions_are_closed_panel_scoped_and_migration_fenced`
>   - !case `output_projection_has_a_separate_byte_bound_without_relaxing_draft_capsules`
>   - !case `known_host_action_grammar_is_bounded_and_only_admitted_for_its_own_panel`
>
> - !check [web-tests](../../../../tests/components/ui/overlay/ToastActions.test.tsx)
>   - !case `keeps actionable errors visible until their log action succeeds`

### Trusted-key adapter and document-local consent

Known-host views share a coordinator source and reuse `KnownHostsList` in either
window. Satellites receive only the trusted-key display projection, never raw
application IPC access. Search and explicitly marked scroll/focus transfer through
the normal ephemeral capsule. Refresh/forget use closed exact-lease actions.

Obtain `beginInteraction` before opening consent UI. Its opaque document/lease
scoped token blocks transfer, window creation, drag grants and close-return while
allowing the confirmed action to be submitted. Each overlapping dialog releases
only its own token. Pending acquisitions release on unmount too. These guards
retire with their document on reload/crash; they are not resource-effect fences.
An admitted action keeps its independent native fence until completion (or the
existing unknown-outcome quarantine after coordinator loss).

The originating window renders the shared controlled `ConfirmDialog`; do not
relay callbacks or open a second coordinator dialog. Show the confirmed key's
algorithm and fingerprint. Compare host, port, algorithm, fingerprint and update
identity atomically when deleting; a stale confirmation must not remove a new
trusted key. Preserve trust-lifecycle rollback and leave failures visible/retryable.
The legacy unconditional plugin operation remains compatible; built-in UI always
sends the expected key identity. Never serialize dialogs, tokens or callbacks into
view capsules, metadata events or persistent layouts.

### Window-ready transfer and connection presentation boundaries

`ConnectionPrompt` is the shared connection/host-key/credential UI, with only a
small display-only host projection and explicit `ConnectionPromptServices`.
It never bootstraps SSH, reads main credential/host stores, or navigates another
window. `ConnectDialog` is the existing main-only adapter: it retains reviewed
native targets, singleton connection acquisition and workspace navigation. Keep
that wrapper out of satellites; missing remote services must not fall back to it.
Quality testing **and cancellation** must use the same supplied owner backend.
Nested credential-forget confirmation belongs to the originating prompt, and a
failed forget must not dismiss consent or clear the saved-credential indication.

Transfer rows accept a `TransferTaskControllerScope` instead of importing raw
execution into their presentation. A native-window controller resolves closed
location kinds from the current owned task; it must not accept arbitrary paths
from the view. Local fallback preserves captured session-identity rechecks and
must never reinterpret a disconnected remote as local. Satellite use without an
explicit controller fails closed. Disclosure, speed-limit editor and unfinished
draft are opt-in grouped capsule state; pending effects are not drafts.

The native transfer adapter resolves source/task-incarnation tickets before every
command. It projects only explicit transfer display fields and inspection
availability, not session handles or writable stores. Closed location kinds are
resolved from the current task in the coordinator; a missing remote never becomes
a local path. Inspect explicitly reveals the main file workspace through the
registered document's native show gateway, without expanding generic window IPC.

The originating task window acquires its interaction before opening the removal
confirmation. Native checks that same interaction at admission and claim. The
coordinator resolves the current transfer ticket for dismissal and restoration.
Changing visibility retires earlier tickets. The journal rechecks the pending
state under the transfer registry lock before updating the local display flag.

Acquire the exact native consent token **before** mounting a reconnect prompt.
Native verifies that token at action admission and again at claim. Sequential
missing-endpoint prompts retain one guard; each effect has its own native fence,
which outlives the dialog. Cancel must not resume a transfer. An expired task or
prompt must remain dismissible and release its UI guard even if remote close
fails. Pause/cancel/resume must await backend admission rather than acknowledge a
fire-and-forget store update.

Reviewed connection handles are private and bound to lease generation, task
incarnation and consent token. Bound their count and idle lifetime, retire them
on owner/source loss, and cancel only their own namespaced diagnostic tests.
Whitelist route hosts for credential/key effects; construct background connection
requests in the coordinator instead of accepting arbitrary targets. Bulk saved
credential status comes from one private preparation, not an unbounded fan-out of
relay jobs. Never return key-installation paths, review tokens or credentials in
read models, capsules, public metadata or events. Native admission cannot be
undone by component cleanup; keep its independent fence until effect completion.

### Independent plugin view transports

Keep frontend activation/readiness in the coordinator; view transports are its
bounded revocable descendants, not competing activations. Import immutable
approved assets by reference. A view must not acknowledge or fail activation;
closing it cannot retire sibling views or dependency consumers. Replacing or
closing activation retires all descendants and their pending calls. Optional
state factories do not themselves grant native window access or provider handle
parity. In particular, do not substitute an async factory shell for a provider's
synchronous Workspace/Screen contract. Retain legacy renderers until explicit
per-document admission, state warnings and domain gateways are available.

Protocol CORS uses the trusted configured development URL's origin, never an
Origin header echoed from a request or a hardcoded port. Packaged application
origins stay unchanged. Keep isolated native QA identifiers/data separate from
the installed application and test actual module imports, not only mock loaders.

<a id="rule-natively-staged-plugin-view"></a>

> !rule-id `natively-staged-plugin-view`
>
> Promote the same staged component and attachment without reactivation; opt-in legacy registration must stay isolated, reject non-reset state, and preserve the source on cancelled or unsupported moves.
>
> - !check [web-tests](../../../../tests/components/layout/panels/NativePluginPanel.test.tsx)
>   - !case `renders an explicitly opted-in legacy registration through the isolated path`
>   - !case `waits for real staged restoration and promotes the same component, DOM node and attachment without reactivation`
>   - !case `retirement aborts the pending scoped factory and cannot acknowledge a late restored tree`
>
> - !check [web-tests](../../../../tests/lib/extensions/runtime/views/legacyViewRuntime.test.ts)
>   - !case `runs an opted-in legacy activate in a view-scoped registration context`
>   - !case `refuses to silently drop legacy view state`
>   - !case `rejects undeclared legacy view registration instead of activating a singleton`
>
> - !check [web-tests](../../../../tests/lib/extensions/runtime/views/frontendViewRuntime.test.tsx)
>   - !case `does not project legacy owners without the explicit manifest opt-in`
>
> - !check [web-tests](../../../../tests/lib/panels/native/panelWindowDrag.test.ts)
>   - !case `does not opt an unsupported panel into native movement`

### Public native-window metadata and lifecycle APIs

`extensions.describe().nativeWindows` advertises the permission-checked
experimental RPCs `workspace.windows.list/observe/create/close` and
`workspace.panels.ownership`. Read methods require `workspace.read`; lifecycle
methods require `workspace.write`. They do not change frozen
`workspace.snapshot` v1, reveal private document tokens/capsules/models, or grant
satellites raw application IPC. Ownership generations and `canMove` are advisory;
all actual mutations still check native state.

List and ownership return the same revisioned native snapshot, including window
roles/readiness/close state, panel IDs and current owner generations. Observe is a
cancellable ten-second long-poll subscribed before inspection; feature progress
alone does not change its revision. `workspace://windows-changed` contains only an
opaque revision invalidation hint. RPC clients can use observe instead of native
JS events; revisions have no durable replay guarantee.

Create returns a hidden host-built satellite placeholder, using existing native
monitor-aware placement and a global limit of 16 windows. It accepts no URL,
script, caller label or arbitrary native command. Empty placeholders expire after
20 seconds. Cancelled creation waits retain native construction to settlement and
clean late empty results, including sent-but-unconsumed replies. Plugin revocation
cleans only its older-generation empty placeholders. Never destroy a populated
window or interrupt an active handoff because its creating plugin retired.

Close only requests the usual satellite capture/return protocol; it cannot close
the coordinator, force-unmount a view, discard drafts, bypass credential consent
or stop SSH/tasks. The reply `{windowId, requested: true}` means accepted, not
closed; observe native metadata for completion or retry after a guarded failure.
Native platform close/capture failure must leave ownership recoverable.
Platform construction/setup errors use the same atomic empty-window reservation
as cancellation and timeout cleanup. A newly ready destination can already hold
an unrelated user handoff before its creator finishes; never force-destroy it
merely because that creator reloads or loses authorization.

### Public moves execute in the source document

`workspace.panels.moveToWindow` requires `workspace.write`, a supported panel and
an existing ready native destination. Its optional `expectedOwner` window and
generation reject stale automation rather than retarget a newer incarnation.
The native request records both document identities, reserves that panel, then
lets only the exact source claim a closed, opaque capture job. Never capture a
satellite's state from coordinator stores or relay arbitrary UI commands.

Only native prepare/ready/commit transfers authority; the RPC completes with the
new owner generation after commit, not after queueing or source capture. Recheck
plugin policy at claim, prepare and commit. The final bounded metadata mutation
holds policy authorization through commit, linearized with revocation. Lock order
is native ownership -> policy -> invocation; retirement releases policy before
native cleanup. The invocation fence synchronously rechecks transport cancellation
and deadline while holding its entry lock through the bounded commit. A cancel
that already returned cannot be bypassed just because the async caller has not
been polled again. Never do resource work, await, or acquire request registries
inside this fence.
Cancellation/revocation before commit removes the queued reservation or staged
offer and keeps the source authoritative. Cancellation after commit does not undo
an accepted move. Reload, crash, timeout, unavailable view and panel removal must
retire only the matching request; effects/resources never become request assets.

Bound pending moves to 32 total and eight per plugin, with a 25-second request
lifetime in addition to the normal handoff deadline. The source executor releases
late claims and in-flight reservations on disposal. A coordinator that finds an
acknowledged offer already retired after a failed commit should reconcile the
current native snapshot, not report a false failure for expected cancellation.
The caller owns request error presentation; satellites do not show unsolicited
error toasts for a plugin's cancelled operation. Transferability remains explicit
adapter opt-in; this API does not grant unsupported providers native parity.

<a id="rule-public-source-move"></a>

> !rule-id `public-source-move`
>
> Claim move work once in the exact source document; recheck policy before commit and preserve the source if interrupted.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/moves/tests.rs)
>   - !case `admission_is_exact_owner_ready_destination_and_interaction_fenced`
>   - !case `only_source_claims_once_and_commit_not_coordinator_cache_completes_reply`
>   - !case `policy_is_rechecked_at_claim_prepare_and_acknowledged_commit`
>   - !case `source_or_destination_document_loss_retires_pending_moves_and_preserves_prepared_source_draft`

### Source-document presentation adapters

Install one private presentation adapter per document. The coordinator adapter
must reject mutations for panels owned by another window; the satellite adapter
uses only its local workspace and floating slots, never main feature stores or
resource bootstrap. Expose closed layout metadata and synchronous set/hide/reveal
operations to the native source router, not arbitrary store access.
Satellite supported presentations are workspace/floating; never silently map an
unsupported sidebar request to another presentation.

A hidden local view retains its original slot, split geometry and portal owner.
Render a pruned visible layout, not a destructive rewrite of the source layout;
revealing must restore the same DOM/draft and group. Removing native membership
still releases the slot and its observers. The adapter is document-local; public
panel APIs route through native ownership, not through a coordinator proxy.

Native focus must reveal the requested panel, not merely raise its window with
an unrelated active tab. Notify only the native-sampled owner lease after focus;
recheck document/generation, and let the source reveal only its exact current,
non-staged lease. Focus never starts resources, restores plugin activation, or
grants a satellite additional application IPC authority.

<a id="rule-panel-presentation-effects"></a>

> !rule-id `panel-presentation-effects`
>
> Require the real source to claim a presentation effect, retain admitted cleanup fences and report only valid completion.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/presentation_jobs/tests.rs)
>   - !case `only_real_source_claims_once_and_reply_waits_for_admitted_effect_completion`
>   - !case `admitted_effect_is_not_released_by_cancel_timeout_close_rollback_or_panel_reuse`
>   - !case `admission_rechecks_consent_and_supported_presentation_and_never_uses_main_cache`
>   - !case `set_returns_actual_source_metadata_and_mismatched_completion_does_not_commit`

### Public panel metadata and admitted presentation effects

`workspace.panels.list/observe/setPresentation/close` are native workbench RPCs.
Read methods require `workspace.read`, presentation changes `workspace.write`.
List/observe project closed layout metadata published by each exact owner
lease/document: window, presentation, visibility, pinning, bounded geometry,
availability and supported presentations. No view content, credentials, draft
capsules, plugin tokens or feature models are included. Frozen workspace v1 is
unchanged. A missing source publication yields `panel.window.viewNotReady`
(list waits up to two seconds, observe up to ten), not fabricated main metadata.
An unavailable file-preview catalogue row remains main-only and never visible.

Layout revisions are independent of resource progress. Subscribe before snapshot
inspection; `workspace://panels-changed` emits only an opaque revision hint.
Stage the destination's actual metadata before acknowledgement and copy it with
the new owner on commit, so a completed move cannot report the old source slot.
Reload/owner changes invalidate old metadata until the exact source republishes.

Set/close reserve a closed source operation with a plugin lease and synchronous
invocation fence. Only the exact source claims it, once. Native Begin rechecks
ownership, interactions, policy and cancellation in ownership -> policy ->
invocation lock order; it is the accepted-effect admission point. Before Begin,
cancellation frees the reservation and cannot mutate UI. After Begin, the
accepted synchronous effect is not rolled back by caller cancellation, timeout
or permission revocation. Its native fence must remain until source completion
or exact-document loss; never expire it while a delayed Begin reply could still
change a view which another window has acquired. Cancelling window close does
not retire a document or free an admitted effect. Panel ID reuse is also blocked
until the effect settles.

After Begin returns, the executor rechecks its lifetime/adapter and synchronously
changes only its own layout, without an intervening await. It completes with
actual metadata (Set must match the requested visible presentation; Close must
be hidden), or releases the job via a cleanup-only exact-source failure call.
Late claims, disposal and adapter replacement never mutate retired views.
Reserve that panel’s publication lane until completion so an older refresh
cannot overwrite the accepted result; other panels must continue publishing.
Limit pending operations to 32 globally/eight per plugin, with a 15-second queued
TTL and a 20-second RPC wait. These are presentation-only operations: hide keeps
the renderer, slot and drafts, and never stops SSH or other running resources.
Unsupported source presentations fail explicitly rather than retarget main.


<a id="rule-panel-model-projection"></a>

> !rule-id `panel-model-projection`
>
> Keep read models bounded and out of metadata; retain cleanup fences on document reload.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/read_models/tests.rs)
>   - !case `projections_are_scoped_revisioned_bounded_and_never_in_metadata`
>   - !case `removal_preserves_direct_native_cleanup_fences_across_main_reload`
>   - !case `native_actions_freeze_transfers_across_reload_until_cleanup_finishes`

### Asynchronous ephemeral view capture

Panel handoff and checkpoints await `captureAsync`; synchronous capture remains
available for synchronous built-in fields but explicitly refuses async-only
fields. A panel shares one capture at a time with a 15-second deadline. Cancelling
one waiter does not release an uncooperative renderer's reservation. All selected
callbacks must settle (including after a sibling fails) before new work is
admitted. Strict JSON, field and aggregate size limits apply without truncation.
Content changes invalidate an in-flight capsule; the window adapter retries only
within its original deadline, then rechecks the exact controller, lease and DOM
root before publishing. No capsule is persisted or added to public metadata.

Factory renderers bind `{version, pluginId, viewId, state}` to their panel scope.
Restore completes before mounting the actual renderer, and stage acknowledgement
waits for its committed readiness, including newly registered child fields.
Loading shells and error fallbacks never acknowledge a destination. Focus/caret
restoration waits for both readiness and ownership commit. Capture source DOM
state before `inert` can blur it, and restore its caret on rollback only after
both local and native freezes are gone. A renderer failure is
contained to its panel; a failed stage rolls back to the original source.
Stateless factories explicitly reject capture rather than inventing empty state.

Satellite close captures all owned panels before native `beginClose`, then checks
its atomically frozen membership matches every captured lease. Failure cancels
only a begun native close and unfreezes the exact original leases; old cleanup
cannot unfreeze a replacement incarnation. Disposing a document cancels pending
captures and prevents late preparation.

This is the asynchronous state/readiness foundation, **not** a plugin native-view
gateway. Transferable built-ins remain explicitly opt-in; satellite plugin
activation/raw RPC, legacy-state warning UX and provider parity are not implied.

### Origin-scoped plugin consent (internal gateway)

A native view's `ui.confirm` / `ui.showMessage` is queued for its exact owning
window and document, never forwarded to the hidden coordinator. Invalidation
contains no prompt text or capability. The closed list/reply gateway derives
native window identity, validates document and request ownership, then rechecks
panel lease, view token, plugin generation/permissions and invocation cancellation
inside the final delivery gate. Staged or frozen views cannot request consent.
The lock order is ownership -> frontend module -> plugin policy -> invocation;
never reenter security or native ownership inside that synchronous gate.

Consent holds a panel interaction until settlement, blocking handoff. There is
at most one confirmation per native window, eight queued UI requests per plugin
and 64 overall. Confirmation times out to false after 55 seconds; messages time
out after 15 seconds. Transport cancellation and permission/document revocation
withdraw old consent without permitting a late approval. The shared confirmation
host runs in both document types without importing the main resource bootstrap.
Existing user dialogs are never replaced; messages are shown once and acknowledged.
Advisory refresh plus bounded polling withdraws expired prompts if an event was
missed. Disposal rejects active consent and ignores late UI replies.

`mounts.runtime.requestForceUnmount` is a separately audited, committed-only
native call. Its host-private `__mounts.forceUnmount` prompt always uses danger
styling and defaults focus to Cancel; public `ui.confirm` parameters cannot select
this route. The pending consent keeps `mounts.write`, the exact origin and the
original invocation attached through reply. Consent binds rule/group/revision/
runtime/session identity; acceptance rechecks it under the group gate and again
at effect admission after filesystem probes. Never reuse consent for a replacement.

The retained unmount policy commits `desired:false` atomically with cancellation
admission under metadata-only origin, policy, invocation and runtime gates (in
that order). Notifications happen after those gates are released. Before admission,
cancellation, revocation or identity changes leave the original intent intact.
After admission, the worker owns the group gate through dismount, process reaping
and host-state settlement, even if result delivery expires or permissions change.
Success clears the runtime/session; failure retains the exact cleanup reservation
with `cleanupRequired` and `desired:false`, so recovery cannot remount it. Final
bookkeeping is completion of an admitted effect, not another plugin-authorized
write. The frontend consent host registers its exact callback before publishing
a dialog, tolerates synchronous accept/dismiss/replacement/disposal and never
closes a later unrelated dialog. Unit subprocess fixtures are not physical FUSE
acceptance; keep that distinction in verification reports.

`mounts.legacy.list/convert/dismiss` likewise require a committed native view.
Capture the original origin and invocation before any wait or spawned worker.
When SQLite's mutex is busy, leave every admission gate before bounded worker
retries; never block an async executor or wait for the DB mutex under policy locks.
Conversion retains the group and mount-registry guards through same-host/group
revision/create-only persistence, ownership transfer and runtime publication without
an async gap after commit, even after delivery cancellation. Failure transfers no
ownership. The legacy user's SSH session is borrowed, never registered as a
host-owned dedicated connection, disconnected by group connection release, or
mistaken for a group connection by recovery.

`mounts.runtime.open/reveal` recheck the original origin, invocation, write grant
and exact rule revision/group/runtime/session at OS-launch admission. Registry and
group reservations span probes, canonical containment and launch, preventing an
unmount/replacement from overtaking a stale snapshot. Nested filesystem timeouts
end delivery only: actual workers retain those reservations and the inherited
native effect until the call returns. Unmount presence/identity probes retain the
same registry/group reservations after a nested probe timeout, before any
dismount is admitted; a retry cannot overtake the still-running old probe.
macOS device queries, canonical resolution,
compatibility opens and bounded Linux mount-table reads share retained workers.
Launch/reveal occurs outside metadata admission gates; accepted work settles
without reauthorization after permission loss. Simulated OS openers and ordinary
subprocesses are not physical FUSE or system-file-manager acceptance.

`mounts.dependencies.documentation` opens only the fixed host-selected platform
link; it does not scan local FUSE paths or run SSHFS merely to open instructions.
Both persistent and legacy entry points capture the original origin/request and
recheck `mounts.read` at browser-launch admission. The bounded actual opener
retains the native effect through completion, including cancelled delivery, and
runs outside admission locks. Staged renderers cannot launch it.

This internal transport and its tests do not declare the production plugin panel
adapter or resource-RPC/native-window parity complete. Keep discovery conservative
until real adapters, actual effect lifetimes and native acceptance are finished.
Panel IDs accept the complete combined plugin/view identity (7 + 128 + 1 + 128
ASCII bytes); do not truncate distinct IDs to fit an older 256-byte limit.

<a id="rule-scope-consent"></a>

> !rule-id `scope-consent`
>
> Open prompts once for the original scope, reject stale replies, and do not replace another dialog.
>
> - !check [web-tests](../../../../tests/lib/panels/native/nativePluginUi.test.ts)
>   - !case `shows once, approves only once and does not repeat a still-listed prompt`
>   - !case `replies false on cancellation and cannot approve the stale callback`
>   - !case `never replaces an existing host dialog and reports busy`
>   - !case `withdraws revoked or expired prompts without sending approval`
>
> - !check [web-tests](../../../../tests/features/plugins/components/PluginSecurity.test.tsx)
>   - !case `does not show a permission modal without an explicit pending execution request`

## Ordinary pages and empty groups

All built-in workspace pages can move to a same-document floating window through
its tab/group menu. `PanelFrame` is the common surface, geometry and Escape layer
for pages and `WorkbenchPanel`; the two are adapters, not separate window systems.
`WorkspaceContents` still owns each page once. `TabContent` reparents the retained
container, preserving editor drafts, terminal instances and component state.
Floating groups keep a dock target and remember their return group; Escape or
Move to workspace redocks, while the tab close action actually closes the page.
Dragging its tab into another group uses the ordinary workspace drop adapter.
Floating geometry is transient and excluded from frozen workspace v1; cold-start
restoration places saved pages in ordinary groups. This is not native-window
handoff, which requires the separate ownership protocol above.

Contributed plugin views may declare `allowFloating: false` in their manifest view
entry. Omission permits floating. The host enforces the opt-out at mutation time
and omits that presentation from discovery and menus. Built-in pages do not have
an allowlist or opt-out. All floating adapters share one stacking clock.

Use `--td-workbench-header-h` for sidebar, panel and tab chrome. An empty group has
no tab toolbar, lock or overflow actions, but its body remains a drop target.
Compact native windows retain only the necessary window-controls/drag safety area.
Workspace panel chrome must not duplicate tab placement/close controls; feature
commands remain in one business toolbar. Output keeps channel, search, severity,
follow, clear and overflow together below the tab strip and registers no tab actions.

## Closing connection consumers

`disconnectOnPanelClose` defaults to true, including older settings files. Explicit
closing releases the exact session only after its last terminal, SFTP source,
editor or monitor consumer disappears. Track both sources of a dual-file pane.
Rule-owned forwarding/mount connections are not released by ordinary page close.
Moving, redocking, hiding or unmounting a view must never disconnect. Opting out
keeps sessions in the background. This additive setting is available through
`settings.get/update` and settings profiles; frozen public preferences v1 is not
silently extended.

The connection manager uses shared `SearchToolbar`/`SearchField` parsing for text,
`@type`, `@status` and `@host` filters. Selection is limited to live visible results;
changing the query clears it. Batch confirmation binds a fixed set of IDs and
cleanup runs with bounded concurrency, retaining failures for retry. History is
searchable but never selectable for disconnection.

<a id="rule-presentation-ownership"></a>

> !rule-id `presentation-ownership`
>
> Move or hide live content without discarding drafts or acquiring another resource.
>
> - !check [web-tests](../../../../tests/components/layout/sidebar/SidebarDock.test.tsx)
>   - !case `collapses and restores a docked AI panel through its activity icon while preserving its DOM, draft and split`
>   - !case `discovers contributed chat sidebars and preserves their live draft when docked and restored`
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/tests.rs)
>   - !case `closing_returns_multiple_panels_to_hidden_main_without_disconnecting_resources`

### Forwarding view-state adapter

Forwarding host selection, rule editor identity, partial input strings and group
editor/name drafts use the common ephemeral panel capsule. External navigation
is consumed into that selection so another document does not need to hydrate the
main navigation store. Drafts bind host/rule/revision; empty port inputs stay
strings until explicit save. New group drafts carry a host identity even before
an ID exists. Cancelling closes and unregisters the draft; capture does not save,
connect, restart or persist preferences.

Provider continuation authority is document-local and must never be serialized or
silently replaced with unrestricted built-in authority. Capturing a provider-owned
editor, pending connection/confirmation, or in-flight rule/group mutation is
rejected. This capture-time guard is not a native effect fence or proof of a
complete forwarding native-window adapter: native resource admission, origin UI,
shared data/action transports and provider handles still require their own gates.

<a id="rule-forwarding-scope-state"></a>

> !rule-id `forwarding-scope-state`
>
> Capture an unsaved draft without triggering save/reconnect; do not restore it to another host or replay an in-flight save.
>
> - !check [web-tests](../../../../tests/features/forwarding/ForwardingViewState.test.tsx)
>   - !case `opens a dedicated workspace tab without storing selection in the forwarding list panel`
>   - !case `does not restore another host's rule or group draft into the destination host`
>   - !case `rejects group work in flight rather than replaying its save in a destination`

### Forwarding shared read sources

Host details and the global forwarding panel retain the same singleton rule and
explicit group sources. The private `forwarding_groups_list` command accepts an
optional host ID; omitting it reads all groups, including groups with no rules.
Consumers filter by host identity, never infer group existence from rule rows.
The first subscriber starts observation and a read; the last subscriber retires
observation, clears the snapshot and fences abandoned responses. Invalidations
coalesce to one trailing read. Group mutations refresh both sources even after
partial failure, and manual refresh retries both. This document-local source is
a prerequisite, not an implementation of cross-window data/action transport.

<a id="rule-forwarding-reader-owner"></a>

> !rule-id `forwarding-reader-owner`
>
> Refresh the singleton native forwarding readers, not a display copy or arbitrary command.
>
> - !check [web-tests](../../../../tests/app/windows/forwardingRefreshActions.test.ts)
>   - !case `refreshes the actual singleton native readers, not the satellite's display copy or an arbitrary command`

### Host-owned mount maintenance and legacy documentation

Plugin queries no longer run global process/bridge cleanup as a hidden preflight.
The existing host recovery loop performs nonblocking registry maintenance, including
one-off mounts with no persistent group. An occupied registry reservation is
skipped until a later pass; healthy workers, ownership and existing cleanup errors
are preserved. Exited workers remain recorded until filesystem absence is proved;
a process exit is not permission to remove an active mount record. Maintenance
publishes a change only when it records a new cleanup status.

The existing `mounts.documentation` RPC uses the same exact-origin/read-grant/
invocation-fenced browser launcher as `mounts.dependencies.documentation`, without
legacy registry cleanup or dependency probing. Both are committed-only native
calls. This does not admit other legacy mount aliases or prove physical FUSE or
OS browser acceptance.

### Forwarding model and service boundaries

The private forwarding read model explicitly projects display-only host metadata,
rule configuration/revision/runtime markers, groups (including empty groups),
session IDs/host IDs/purpose and rendered error messages. It does not clone host
key paths, notes, credentials, proxy settings, plugin grants or arbitrary error
objects. The coordinator retains the same rule/group readers as local consumers
only while a destination/transfer needs them; subscribing to the publisher alone
starts no I/O. Original shared readers fence abandoned responses on release.
Read-model publication remains subject to the native size and ownership gates.

Rule/group/session hooks can consume an explicit read scope without starting
local readers or hydrating writable stores. Existing controller, row and group
components use a complete `ForwardingActions` scope for mutations and clipboard;
only the main-document implementation owns IPC and committed source updates.
A rejected scoped service never retries through the built-in implementation.
Provider continuations remain document-local authority and are reauthorized after
scope acquisition. Capture action identity and editable fields before that await;
never serialize provider authority or transient connection credentials as drafts.
The main implementation refuses satellite effects. Disconnect observes native
failures, retains failed sessions and continues the remaining captured batch.

These are reusable data/service adapters, not complete native forwarding support.
Host dialogs, connection review/confirmation origin guards, provider-native
handles, closed native action transport and actual resource-effect fences still
need integration and acceptance before adding forwarding to native discovery.
No satellite renderer or forwarding transfer admission is enabled by this work.

Builtin forwarding stop now binds the displayed rule revision and exact runtime
incarnation, including an explicit inactive snapshot for pending starts/retries.
The automation admission lock covers registry/DB CAS and pausing; rejection does
not cancel a newer attempt or change recovery intent. Cleanup is spawned before
returning its delivery handle and retains the listener's group-connection owner
until shutdown. Historical callers omitting both tokens retain their existing
behavior; instance-only requests reject, never fall back to a blind stop. These
are domain correctness guarantees, not native-window action/origin admission.

### Builtin forwarding native mutation ingress

The private `panel_window_forwarding` grammar currently accepts rule saves,
exact-snapshot stops/removals, group saves and empty-group removal. It accepts neither a
provider origin, SSH IDs, arbitrary command names nor caller window labels.
Reviewed start credentials use a separate closed, bounded, request-local payload;
never publish them in read models, layout capsules, logs or events. Save binds revision/group/automation explicitly; non-loopback
exposure requires a current interaction from that same document and panel lease.

Admission checks the native IPC label, document, exact lease and live panel;
a worker rechecks them while holding ownership over the synchronous domain
transaction (ownership → automation for stop/removal → forwarding registry → database).
Only one direct operation per panel is admitted; replies await the guard's actual
settlement, including descendant cleanup of the last pooled transport. The actual-effect guard lives
inside the native worker, not the JS response; stop/removal retains it through already
spawned listener/connection cleanup. Reload or lost consent before the final gate
rejects; cancellation after commit is not rollback. Removal cannot erase a direct
native effect's sole fence. Historical relay jobs keep their separate settlement
and unknown-outcome quarantine across panel removal.

Removal requires the original live deletion-confirmation interaction, rule
revision and exact runtime (or explicit absence). Runtime validation precedes the
metadata transaction under the same registry lock; a stale runtime cannot delete
metadata before rejecting. Rule, revision, automation settings and group membership
are deleted atomically, leaving the group itself intact. Rejection must not pause
newer recovery or cancel newer starts. A later confirmation in the same document
cannot authorize the original request after its consent disappears.

This ingress and its typed document client do not constitute a complete native
forwarding adapter: connection/prompt and provider handles, deletion-confirmation UI,
clipboard/host dialogs and the satellite renderer still require integration and
acceptance. Forwarding transfer discovery remains disabled. Never add per-method
raw-command fallbacks to make an incomplete remote service look complete.

### Reviewed builtin forwarding starts (private gateway)

`prepareStart` returns only prompt-safe host/jump metadata and a native route
review, never a full host/key path/proxy/credential record. `start` binds that
review, rule revision and the original live owning-panel interaction. It forces
background forwarding purpose and host-owned group pooling; arbitrary SSH input,
foreign jump credentials, caller window labels and provider authority are not
accepted. This transport is not yet a complete connection-prompt adapter:
actual prompt/provider/renderer integration remains mandatory before forwarding transfer discovery is admitted.

The private `probe`/`trust` operations bind the same rule revision, route review
and original interaction. Only bounded credentials for actual reviewed jump
hosts are accepted. Trust re-probes the exact route, compares the displayed
fingerprint and expected hop, and observes proxy/keychain state outside locks.
Its final ownership-held write checks the rule revision/host and native route
under the same DB guard before approving only the observed endpoint and returning
an advanced review. Failed or retired operations cannot approve a replacement
rule, host, route or dialog. Transport cleanup retains the effect through actual
settlement even when IPC delivery is lost; these methods do not enable discovery.

A private `WorkLifetime` may carry a synchronous native publication authority.
Bounded descendants inherit the effect and check before worker admission and
network/authentication steps. Route/keychain observation stays outside ownership
locks; final unpublished-session insertion and listener admission recheck the
exact original window/document/lease/interaction under short ownership guards.
An opaque observed-start proof remains paired with its pending listener, so slow
OS inspection never happens while ownership/automation/registry locks are held.

Pending routes/listeners and unreceived deliveries retain their effect across
caller retirement and descendant cleanup. Cleanup scopes keep the fence without
requiring fresh consent to dispose the original resources. Remote-forward
cancellation retains it through the SSH peer acknowledgement, not just enqueue.
Admitted listeners release the temporary start effect while keeping their group
transport, so a running rule does not permanently block panel movement.

<a id="rule-host-forwarding-start"></a>

> !rule-id `host-forwarding-start`
>
> Use exact request-owned forwarding operations, cancel the captured request and release its document lease on reload.
>
> - !check [web-tests](../../../../tests/features/forwarding/start/ForwardStartGate.test.tsx)
>   - !case `queries pending requests without needing an event, shows captured endpoints, and cancels the exact request`
>   - !case `handles a native event and releases the document lease before the actual application reload`
>   - !case `uses only request-owned native operations and the captured jump list`

### Reviewed builtin forwarding credentials (private gateway)

`credentialStatus`, `saveCredential` and `forgetCredential` bind the original
owning-panel interaction, exact rule/revision/host and route review. Status
returns a boolean only; writes accept a bounded request-local password, never a
physical keyring identifier, caller-selected service or provider origin. Only the
reviewed target or its actual jump hosts may be addressed. Credential binding
admission and publication repeat native origin, rule and route checks together
under short authority → DB guards. The captured credential request retains its
original authority even outside the submitting task scope; platform read/write
callbacks run with neither guard held. Revocation or a rule edit during OS access
cannot publish the staged item or erase a replacement binding.

Exact-item retirement requires no replacement consent. The existing finite
cleanup runner retains originating effect fences through admitted OS work,
including late producers and canceled coordinators; a replacement runner's empty
scan cannot settle an older worker. Durable cleanup failures keep their original
records rather than retrying a save or following a changed logical target. These
services are prerequisites, not complete prompt/provider/renderer integration or
permission to advertise forwarding native-window support.

### Reviewed builtin forwarding connection tests (private gateway)

`test` binds the original window/document/lease/interaction, exact rule revision
and reviewed route, accepting only bounded credentials for actual jump hosts.
Its lowercase UUIDv4 `testId` is private correlation, never the global SSH test
identifier: native code generates a separate internal diagnostic ID and uses the
existing three-sample, 25-second measurement budget. Results recheck rule/route
and original authority before committing; a canceled or retired test cannot
publish a late result or admit another network/credential worker.

`cancelTest` signals only the exact originating scope. It remains usable during
that panel's occupied effect fence and after the original consent is retired,
because disposing that same admitted work requires no new consent. It grants no
permission to cancel another window, document, lease, interaction or global SSH
test. Early cancellation leaves a sticky tombstone; at most 64 records are kept,
and live-dialog history is never evicted to admit a replay. Retiring the original
scope cancels active work and reclaims settled records. Result commit wins once;
a later cancel is idempotent, not rollback.

A cancellation acknowledgement is not IO settlement. The original native effect
and panel-removal/transfer fence remain until admitted workers and actual
transport cleanup finish, including work outliving the test future. The owning
test's IPC reply awaits that settlement. No global `ssh_cancel_test` fallback,
provider authority serialization or forwarding discovery admission is added.

### Reviewed builtin forwarding key installation (private gateway)

`installKey` requires the exact original panel interaction, displayed rule
revision/host and route review. It accepts bounded request-local password/jump
credentials, never caller-selected key paths, keys, session IDs or provider
origins. Descendant authentication workers also retain the original native
origin and rule predicate; a later dialog cannot replace retired consent.

Shared key setup observes OS/proxy state outside authority/DB guards, then checks
origin, route and the additional rule CAS together at local-publication admission,
before remote directory/create/append/write admission and in the same DB guard
that switches the original host to key authentication. The staged local private
key is checked again after generation and before non-overwriting publication;
a denied publication removes its staging file. Remote WRITE is checked again
after APPEND open and its exact handle is closed on failure. WRITE and CLOSE
acknowledgements must arrive before local authentication settings may change.
No ownership/DB lock spans key generation, filesystem or network IO.

External effects already admitted are not rolled back: a local managed key or
remote directory/file/key may remain after a later error/revocation. A rejected
final CAS must not switch a replacement host/rule to key authentication. Private
SSH setup and actual transport cleanup retain the native effect until settlement,
not just RPC delivery. The native reply is `null`, with no key path/bytes; success
closes the prompt and future actions prepare a fresh review because authentication
changed. This prerequisite still does not enable forwarding native discovery or
replace the remaining prompt/provider/renderer integration and full acceptance.

### Origin-window builtin forwarding prompts

`createForwardingWindowPrompt` supplies every `ConnectionPromptServices` method
through the closed native gateway. It captures exact rule/lease identity and
acquires an original interaction before `WindowForwardingConnectDialog` mounts
the shared interactive prompt. Only display host/jump metadata reaches React;
route reviews, typed credentials and correlation records remain document-local,
never layout capsules, model broadcasts, plugin messages or writable host stores.
Provider hosts/routes reject here until their separate native handles exist.

React starts probe and credential reads concurrently. The adapter serializes
actual native requests (including independent jump status reads), recovering its
queue after errors without retrying effects. Successful trust advances the review
inside that queue before the next request. Editable input is captured at service
submission, not when a queued job eventually starts. The native host owns SSH
purpose/grouping; arbitrary SSH parameters are not relayed. `forward.changed`
clears typed credentials and disables reconnect until the prompt is reopened.

Cancellation bypasses the queue and stays tied to the original correlation and
interaction; it does not unblock queued work before native test settlement.
Live-dialog history is bounded64 with no replay/early-cancel eviction. Closing,
failed preparation, replacement identity, unmount and lifecycle replay retire
that exact original interaction, including late acquisitions. Local dismissal
does not wait for IPC; late results/queued writes cannot revive it. Actual native
workers retain their independent effect fences through settlement. Equivalent
read-model refreshes must not reacquire consent/restart probes. Nested credential
forget remains the shared document-local controlled confirmation.

This complete builtin prompt service/UI prerequisite does not itself mount the
full forwarding renderer or provide provider/disconnect/host-dialog adapters.
Forwarding transfer discovery and `nativeWindows` remain disabled until those
and the full ordinary-page/native acceptance requirements are complete.

### Original forwarding confirmations

`WindowForwardingConfirmationScope` composes the shared controlled `ConfirmDialog`
with an original `createPanelWindowInteraction`; the builtin connection prompt
uses that same lifecycle primitive. The forwarding controller supplies cloned
rule/edit inputs and fixed disconnect session IDs to a document-local confirmation
service. The exact original interaction is passed only to the corresponding
save/remove/disconnect action, not provider authority or checkpoint state.
Native scopes acquire before displaying approval, retire late acquisitions,
refuse overlapping replacement, and invalidate retained callbacks/visible UI on
client or lease replacement. Equivalent read-model updates and lifecycle replay
must not reacquire or silently replace visible consent. Pending/visible approval
blocks capture and is never restored as an already-approved draft. A satellite
without an explicit confirmation service fails closed rather than borrowing the
main dialog store. Main-document behavior keeps the existing confirmation host.
This UI boundary does not itself provide native disconnect/provider/host services
or the full forwarding renderer, and does not enable native transfer discovery.

### Exact forwarding-session disconnect

The private native forwarding gateway accepts `disconnect` with a fixed builtin
host/session and the original confirmation interaction. It does not proxy raw SSH
commands or accept serialized provider authority. Under the current owner guard,
a short automation → registry → database → SSH-manager transaction verifies a
published, non-terminal forwarding session for that host before detaching any
listener or invalidating a pending start. A denied selection cannot pause newer
recovery. Successful manual disconnect pauses the selected session's rules and
pending siblings in the same host/group, not other groups or ungrouped rules.

Exact listener/transport handles retire outside those locks. Remote cancellation
acknowledgement, mount cleanup and transport closure retain the initiating effect
independently of IPC delivery or withdrawn consent; cleanup is not a new connect
permission. Failure of one listener does not skip remaining transport retirement.
Leftover mounts report incomplete cleanup rather than false success; this is not
real FUSE continuity acceptance. Main-window panel removal remains fenced until
actual admitted work settles. The full forwarding renderer/provider/host services
and cross-platform physical drag acceptance are still prerequisites for enabling
native transfer discovery.

The same private forwarding gateway supports bounded `copyAddress` text writes
(up to 512 UTF-8 bytes; no control characters). It has no clipboard read, raw
command or provider-origin field. Actual worker admission rechecks the exact
window/document/lease before OS access, outside ownership locks. An admitted OS
write retains the native effect through settlement even if IPC delivery is lost;
it cannot be rolled back by later document retirement. This primitive alone does
not admit a complete forwarding view or provider adapter.

### Selected forwarding-provider attachments

The private native plugin-view gateway can describe the selected forwarding
provider and attach a scoped child to an exact owned forwarding lease or staged
offer. Selection comes from host settings, not caller-supplied activation tokens.
The descriptor contains module identity and a selection revision, never the
singleton activation credential. Opening reuses that running activation; it does
not start a plugin or run `activate` again. `allowFloating: false` is respected.

The child is bound to the native caller document, panel, builtin host, selected
view/runtime and selection epoch. Switching away and back cannot revive an old
descriptor or child. Module loading, call admission, origin checks and UI replies
recheck the binding; host removal, permission loss, runtime retirement and native
document/offer invalidation revoke access. Exact handoff promotes the staged child
using the existing view lifecycle, while admitted effects retain their independent
settlement fence. Closing a child never closes the singleton or a replacement child.

Attachment alone does not confer mutation authority or provide a complete
provider renderer. A native child cannot use the raw main-document
`forwarding_provider_open` bridge. Provider actions/prompt integration still need
their own exact-origin native services before the forwarding adapter is admitted
for discovery; an attachment does not register an ordinary sidebar adapter or
enable native-window discovery.

<a id="rule-forwarding-provider-fence"></a>

> !rule-id `forwarding-provider-fence`
>
> Keep the child attachment bound to selected exact provider; revoked or old callbacks cannot fall back to main or gain write access.
>
> - !check [web-tests](../../../../tests/features/forwarding/runtime/windowForwardingProvider.test.tsx)
>   - !case `loads only the selected native child and maps all write continuations to that exact attachment`
>   - !case `snapshots read-only grant hints and does not promote declared or mutated metadata into write access`
>   - !case `retires original callbacks on owner replacement even if the old action service still exists`
>   - !case `denies all retained callbacks after selection retirement or view disposal, without main fallback`
>
> - !check [web-tests](../../../../tests/features/forwarding/ForwardingProviderFactory.test.tsx)
>   - !case `preserves a real main provider factory draft through native staging and back without reactivating the singleton`
>   - !case `never reactivates a no-createView legacy module in the destination or discards the still-mounted source draft`

### Native forwarding-provider mutation ingress

The private native plugin-view gateway also accepts a closed `forwarding`
request with the original native child token, committed lease and typed mutation.
It never accepts caller-selected plugin identity, permissions, provider bearer
origin or arbitrary invoke. Staged/frozen children cannot mutate. Admission and
actual short domain effects recheck the exact original child, selected module,
selection epoch, read/write policy, builtin host and captured rule/group revision.
Write operations require `forwards.write`; reads retain the existing provider
read policy. Callbacks under these locks must not reenter frontend/security or
perform OS/network I/O.

Provider-created listeners retain the originating plugin generation for runtime
cleanup. A delayed network setup cannot publish after selection or permission
loss. Already-admitted stop/disconnect cleanup retires its original handles even
if selection is revoked; actual descendants keep the panel fence until settlement.
Diagnostic cancellation is bound to the original child, not a replacement or the
builtin route, and policy loss cancels pending provider diagnostics.

This is a service ingress, not the complete `ForwardingActions`, provider prompt
or production satellite renderer. It does not enable native-window discovery or
relax the raw main-document frontend lease bridge.

### Original-window provider connection prompts

The shared `WindowForwardingConnectDialog` can use an explicit native provider
child. All prompt phases use that same child transport: preparation, trust,
diagnostics/cancellation, credentials, key installation and managed rule start.
The panel client supplies only the original interaction lifecycle, never a builtin
mutation fallback. Equivalent read-model refreshes preserve consent; replacing the
child, provider client, rule revision or native owner retires the old scope. Late
preparation/completion cannot be delivered to replacement callbacks. Secrets stay
in direct prompt requests and are not checkpointed or projected into read models.
Following batch targets are captured in order with original rule revisions and
one builtin host. Each following rule is prepared independently, and may start
only against the route already reviewed by the prompt. Per-rule listener failures
are reported without skipping later rules; invalid host credentials/trust stop the
batch to avoid repeated authentication failures across independent SSH groups.
Results contain rule/session metadata and errors, never credentials. A successful
start cannot be replayed by retrying a failed completion callback; opening a fresh
prompt is required. Partial failures reach the host callback or an error toast.
This still does not supply a complete satellite renderer or forwarding adapter.

### Shared native forwarding-provider surface

`WindowForwardingSurface` uses the shared persistent rows/editor composition,
but discovers its provider through the native selection descriptor, not main
settings/security stores or `frontendRuntime`. The optional write capability is
an informational hint from current grants, not declared permissions or mutation
authority. Every effect still uses the original native child and reauthorizes.
Factory creation never starts another singleton or falls back to a builtin
mutation when the selected provider fails.

Selection, security, runtime and ownership notifications trigger coalesced
metadata reads; their payloads are never passed to the plugin. An unchanged
descriptor preserves the component, attachment and draft. Selection revision
changes (including ABA), write-capability changes and deselection retire the old
source. A transient discovery error retains its draft and offers explicit retry.
Staged views can read; promotion replaces action ownership without remounting the
child, and captured old-owner callbacks cannot mutate. Late imports, observers
and attachments are released on retirement. This shared surface is not yet
`SatelliteApp` admission or complete native-window acceptance; discovery remains
disabled until the complete adapter set is accepted.

`WindowForwardingPanel` is the view-only production composition used by the
satellite renderer. It consumes the coordinator's explicit forwarding model and
does not subscribe to main host, SSH, navigation or dialog stores. Its stable
display owner survives staged promotion, while committed lease effects acquire
fresh action services; transfers, interruptions and replaced records freeze old
callbacks. Confirmation ownership changes no longer key/remount the content tree.
Provider drafts and native editor fields participate in the existing ephemeral
panel capture contract; credentials and original action tokens do not.

Manual refresh uses a closed, no-argument `refreshForwarding` relay, scoped to
the exact forwarding panel, to invalidate the actual singleton rule/group readers.
Refreshing a satellite display copy alone would not reload backend data. The
renderer route is implemented separately from transfer/discovery admission;
forwarding remains outside the transferable adapter allowlist pending complete
state/readiness and real native handoff acceptance.

Selected-provider discovery registers a private readiness field in a child layout
effect, before the destination's parent checks admission. Metadata loading is not
readiness: the existing capture controller also waits for the actual factory's
module import, state restoration and committed renderer, including fields added
during that wait. Explicit no-provider metadata admits the builtin surface;
discovery, import, restore or render failures reject staging rather than admitting
an error/loading shell or silently falling back. An unmounted readiness binding
rejects its original waiters and cannot be revived by late discovery. Explicit
retry creates a fresh provider factory; old rejected waits stay rejected.
The `forwarding.selection` capture field is only a null admission marker, never
plugin state, credentials or action authority. These readiness tests do not replace
real native handoff acceptance or enable the transferable adapter allowlist.

The main forwarding provider path now uses the same `plugin.factory` capture
contract for factory-only contributions. Its private selection gate waits for
the original committed view scope and child readiness before acknowledging a
source or restored view. A visible builtin recovery surface after provider failure
is not permission to capture that failure as an ordinary builtin panel. Providers
with synchronous required Workspace/Screen slots are not opted into this path.

Existing `views.register` renderers retain their original component and activation.
Their source capture requires exact per-instance state-loss consent and records
only an explicit reset, not invented empty state. If the module also exports
`createView`, that reset can open a fresh scoped destination factory without
another singleton activation. A module with no factory is still not remotely
renderable: destination staging rejects it and preserves the original source.
Full no-factory legacy presentation and real native handoff acceptance remain
required; this source compatibility guard does not claim to complete them.

A captured provider identity is also required during initial destination
selection. Deselection between capture and discovery cannot silently admit builtin
rows while discarding `plugin.factory`; the destination rejects and leaves the
source available. This obligation clears only when the matching selection has
committed its renderer (whose own factory binding still owns restoration/readiness),
so subsequent explicit user deselection of an already restored view remains valid.

### Forwarding renderer integration and native handoff checks

`renderablePanel` separates production capture/staging integration from public
movement admission. Forwarding now uses the actual `NativePanelView` interaction,
readiness, DOM/focus and checkpoint shell in both documents, but remains outside
`transferablePanel` and the native movement allowlist. A renderable view is not a
new permission to create or move a window.

Provider discovery snapshots its exact staged/owned target. A reply or failure
from a target retired during promotion is revalidated against the current target,
not applied as a new provider selection. The committed action-service lifecycle
also triggers metadata revalidation: native invalidation can arrive before the
local coordinator commits the new lease. Neither route resets the provider child.
A discovery-error Retry rechecks metadata while preserving the existing draft;
only an explicit factory-render retry replaces a failed factory. Actual current
discovery failures still block readiness/capture and never authorize mutations.

An isolated macOS check exercised the real production `SatelliteApp`, original
capture/restore and native coordinator ACK/commit for two main/native round trips.
Edited provider drafts survived both directions, the original managed SSH group
session and forwarded TCP echo remained live, and singleton activation stayed at
one. The check used explicit first-party prepare/commit, not an OS pointer drag.
It does not cover no-factory legacy views, FUSE continuity, Windows/Linux pointer
release, mixed DPI or the remaining page/provider adapters. Full parity acceptance
is still required before enabling native-window discovery or public movement.

### One-off mount snapshots and resource controls

The native-view gateway explicitly admits four existing compatibility RPCs:
`mounts.list`, `mounts.dependencies`, `mounts.open` and `mounts.unmount`. These
names do not enable a general `mounts.*` relay. Listing is a pure, plugin-owned
registry snapshot and can run during staged rendering; it does not fingerprint
packages, reap processes or probe filesystems. Dependency detection shares the
reviewed retained probe/kill/reap path and remains committed-only.

Opening a one-off mount now uses the same retained registry transaction as managed
opening, rather than listing a mount and later opening an unreserved path. Its
original plugin ID/generation must still own the exact record, and live transport,
mount identity and canonical containment are checked before launch admission.
Converted, replaced, unhealthy or another plugin's mount cannot be opened. The
registry reservation spans slow probes and the actual OS opener; closing a view,
cancelling delivery or retiring a grant cannot release an already admitted effect.
No terminal SSH session is disconnected or adopted by opening its mount.

The unmount alias uses the original admitted lease and the existing exact-origin,
invocation-fenced owned teardown. It retains the registry, nested probes and child
reaping through settlement. Existing owner/generation checks and the legacy force
argument semantics remain intact. The public v1 request/result contracts do not
change. Mount creation and browsing have separate follow-up integrations described
below. Ordinary subprocess/OS-opener test seams are
not physical FUSE or file-manager acceptance, nor complete resource-RPC parity.

### One-off mount directory browsing

`mounts.browse` now uses the same bounded, independent read-only SFTP channel as
managed directory queries. It binds the original plugin grant, invocation, native
origin and exact SSH handle; late OPEN and peer CLOSE keep the movement fence until
actual cleanup, without disconnecting the shared parent connection. The native
command compatibility entry point shares this path rather than the old unowned
listing helper. Staged native views cannot initiate this network operation.

The existing `{path, entries}` result remains a complete directory-only listing:
there is no `nextOffset`, silent first-page truncation or dependency on resolving
an unrelated home directory. Oversized/hostile replies fail explicitly. The newer
`mounts.paths.remote.browse` keeps its existing paged result. The subsequent one-off acquisition integration is described below; browsing alone
does not imply complete native-window parity.

### Forwarding native-window delivery

Forwarding now exposes the same new-window and existing-window move actions as
the other admitted panels. Both TypeScript rendering/movement and native creation
allowlists opt in explicitly. This does not loosen staged resource admission,
prompt/effect movement fences or general plugin nativeWindows discovery. The
existing capture/stage/commit path retains drafts and promotes the same restored
provider tree; unsupported legacy providers can still reject a move without
retiring the source. Physical cross-platform dragging remains follow-up acceptance.

Within the native forwarding window, the projected host list remains available
when a host is selected. Selecting a host changes the window's detail, and the
list keeps its import entry. The main document opens its selected forwarding
host in a workspace tab and supplies the organization and batch controls.
The native window continues to use its existing projected data and scoped
forwarding services.

### Native one-off mount acquisition

`mounts.mount` now has a committed-only native call policy. It keeps the frozen
request/result shape and original plugin lease, invocation, document/view origin
and exact authenticated SSH handle. Path preparation and startup use bounded,
retained workers; filesystem validation does not block the renderer/runtime.
Failed readiness or final admission awaits cleanup of the exact registered mount.
An unreceived startup result also owns cleanup, including child reaping and SSH
channel CLOSE settlement, without disconnecting the borrowed parent session.

Only successful startup publication releases the creating call's channel fence;
the mount then belongs to the registry and can survive view movement. Dropping a
failure-path release callback does not release that fence. Existing managed mounts
share the same owned transport. Real loopback SSH tests cover transport traffic,
accepted-resource detachment, failed-startup CLOSE and a usable sibling channel;
ordinary subprocess tests cover lost-result cleanup. These are not a real FUSE
mount or cross-platform native UI acceptance claim. General native-window parity
and the other adapters listed above remain follow-up work.

### Preview coordinator and view state

The main preview owner, above `PreviewFrame` and `NativePanelView`, now publishes
both the existing public metadata registration and a separate host-only active
read registry. Removing a presentation body must withdraw neither registration nor
its exact local/SFTP read. The private window publisher serializes resource/model
updates and coordinator restarts, deduplicates unchanged resource publications,
and follows only the current read source. Native snapshot notifications do not
feed back into model publications. The underlying ticket appears only in the
main-only resource command, never the model, public observation or view capsule.

Text content stays in the private read model, not the <=1 MiB view-state capsule.
The preview model alone permits 16 MiB serialized JSON: a <=2 MiB decoded file can
expand sixfold when escaped. Other model/capsule limits are unchanged. Read/decode
failures use a fixed display message rather than serializing arbitrary native
exceptions. Markdown mode, PDF page/zoom, and audio/video position/volume/mute/rate
have explicit attempt-qualified capture bindings. Text caret/scroll and PDF/Markdown
scroll use the common DOM geometry markers; staged text never takes focus.
Restored media is paused and cannot autoplay during staging. The shared display
renderer now consumes supplied data/services without acquiring file resources;
its readiness stays pending for spinners and waits for real content/load/render.

### Native preview presentation

Docked previews opt into the same explicit new-window/return flow as other native
panels. Main retains the source and publishes the endpoint model before admitting
a presentation child; a private acknowledgement prevents discovery from racing an
absent model. Satellites render the injected text/media/PDF data through scoped
read-only handles. `createView` restores provider drafts without singleton replay;
the same provider Body and staged handle survive promotion. Temporary frozen
selection discovery cannot unmount a retained draft. Readiness retries retired
bindings only if live replacement bindings exist; removing a pending renderer
still rejects the original wait rather than acknowledging an empty panel.

Every effect rechecks the preview ID, attempt, revision and native lease at main.
Provider actions require `ui.trusted`, `filePreview.read` and the host-selected
`fs.read`/`sftp.read` endpoint grant; mutations also require `filePreview.write`.
Providers cannot forge renderer ready/decode/edit reports. A successful close/edit
may receive only its empty acknowledgement after self-removal, never data from a
replacement lease or reloaded document. Media stages paused, captures playback
intent, and attempts resume only after commit/rollback; OS autoplay policy may
still require the user's Play gesture.

macOS acceptance used the production SatelliteApp and preview body for four actual
local roundtrips (text, image, PDF, audio), unchanged source/ticket identity,
provider drafts, PDF page/zoom, paused audio position, native provider retry and
isolated plugin/session cleanup. It is not remote-SFTP, physical pointer dragging,
cross-platform or FUSE acceptance. Quick Look remains main-local: returning a
satellite directly into Quick Look is explicitly unsupported; return to main first.
Local Quick Look/panel state continuity and broader workspace rollout remain
follow-ups, not reasons to claim general `nativeWindows` support.

### Native host-list presentation

Hosts use the shared tree/table renderer and a private display-only read model.
The projection explicitly enumerates metadata; credentials and connection routes
are not serialized. The closed native action grammar accepts opaque host/group
incarnation markers, not raw hosts, settings patches or arbitrary IPC commands.
Main re-resolves targets after revealing itself and again at destructive
confirmation, rejecting edited, removed or recreated targets.

Search, group collapse, focus and supported factory-provider drafts travel in the
view capsule. Main owns credential, SSH-config and import/export dialogs outside
the movable list. Satellite actions reveal those dialogs in main rather than
bootstrapping another application owner. Host-list factories require no synchronous
workspace slot and now receive the same main-window factory adapter as forwarding
and task providers. Factoryless providers remain on the existing compatibility path.

macOS acceptance covered actual builtin and factory-provider window roundtrips,
search/collapse, favorite writes, table/sort actions, main-owned export-dialog
opening, singleton activation count and isolated plugin/host/session cleanup.
It is not real SSH, physical pointer drag or cross-platform acceptance.

<a id="rule-host-navigator-natively-retained"></a>

> !rule-id `host-navigator-natively-retained`
>
> Retain host search, focused row and collapsed groups through native restore.
>
> - !check [web-tests](../../../../tests/features/hosts/panel/HostPanelWindow.test.tsx)
>   - !case `preserves search, collapsed groups and focused row through native capture/restore`

### Native plugin-list presentation

The plugin browser has one shared renderer and an explicit metadata-only model.
No runtime IDs, fingerprints, grants, frontend module descriptors, download URLs,
archive hashes, readmes or Node runtime configuration are published. Source URLs
and installed paths remain intentional display hints. Search, tag, scope and page
use the view capsule; the main store remains compatible with detail-page navigation.

Native commands accept closed operations and opaque catalogue/installed-entry
incarnation markers. Main re-resolves after revealing itself and at installation
confirmation; changed/removed entries and cross-source installs are rejected.
The actual archive URL/hash and installation authorization stay main-owned.
Local installation dialogs live outside the movable browser, so moving the list
does not discard an archive inspection or install draft. Detail/settings actions
reveal main; this adapter does not claim native detail-page/settings support.

<a id="rule-native-plugin-list-actions"></a>

> !rule-id `native-plugin-list-actions`
>
> Reject plugin list install payloads at the closed native action grammar.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/actions/plugins/tests.rs)
>   - !case `commands_are_closed_and_never_accept_install_payloads`

### Native host metadata reads

The exact `hosts.snapshot`, `hosts.sourcesSnapshot`, `hosts.routes.get`,
`hosts.routes.observe` and `hosts.getFields` methods are staging-safe retained
reads. Saved snapshots recheck read authorization outside the DB guard; route
and own-field queries use their existing authorized, bounded admission workers.
Discovery snapshots only clone bounded in-memory metadata. Schema-change reports
do not migrate or write field values. Original plugin grants, generation, view
origin and call lifetime remain checked by the native gateway, including after
worker settlement; dropping a caller does not prematurely release the move fence.

No prefix/get-name inference: host mutations, imports/exports, SSH-config access,
column/decorations publication, credentials and connection APIs are not admitted
by this change. General `viewFactories.nativeWindows` remains false. Existing
reader cancellation/revocation tests and native policy/lifetime tests are not a
claim of actual SSH/FUSE or cross-platform UI acceptance.

<a id="rule-host-window-actions"></a>

> !rule-id `host-window-actions`
>
> Native host display and actions keep exact target identity, recheck confirmation and do not mutate source-owned hosts.
>
> - !check [web-tests](../../../../tests/features/hosts/panel/HostPanelWindow.test.tsx)
>   - !case `projects only display metadata and rotates target incarnations across edits/deletion/recreation`
>   - !case `rejects stale target mutations, revalidates after revealing main and never edits source-owned hosts`
>   - !case `revalidates destructive confirmation after the main-owned dialog is opened`

### Terminal session handoff foundation

`beginTerminalHandoff` atomically reserves only the requested, deduplicated
sessions before asynchronous preparation. Reservations cover all preparations,
including cancellation: a late detach cannot run after rollback. Check
`isCurrent()` before native ownership transfer, then `commit()` only after the
destination owns the stream. A committed source must never reattach, even if it
has already unmounted. Idempotent rollback retries only failed original
participants, not replacements registered under the same ID. Background suspension
owns a separate batch; resume notifications cannot steal another pending handoff.

The private terminal JSON codec explicitly maps undefined character sets, tab
stops and private modes to reversible null fields, including charset-array holes.
Restore supplies xterm's undefined values rather than JSON nulls. Version, shape,
byte, node and depth checks run before teardown/restore; oversized snapshots are
refused, never truncated. Panel transport is limited to 1 MiB; background retains
the existing 64 MiB budget and native aggregate limit. Background snapshot v2 uses
this codec and still reads v1. Screen/input drafts remain ephemeral in memory,
never in preferences, logs, the plugin bus or public discovery.

This batch integrates background restoration and exercises the actual distributed
xterm parser across JSON, Unicode packet boundaries, alternate buffers, charsets
and keyboard modes. It does not enable terminal native windows. Document/panel-
leased native PTY endpoints, main-owned actions/shared resource handles, the page
adapter and real SSH window acceptance remain required.

<a id="rule-native-terminal-admission"></a>

> !rule-id `native-terminal-admission`
>
> Bind a concrete terminal only through main and separate exact-generation stream input/output authority.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/terminal/tests.rs)
>   - !case `only_main_binds_a_live_concrete_resource_not_an_arbitrary_prefixed_panel`
>   - !case `exact_document_and_generation_control_input_and_output_separately`
>   - !case `grammar_rejects_arbitrary_ssh_selectors_and_unknown_operations`

### Native terminal stream endpoint

The private `panel_window_terminal` broker lets only main bind an existing,
published, user-managed PTY. Plugin/dedicated background connections are ineligible.
Binding captures the exact writer channel instead of resolving/reconnecting by ID.
A dynamic `terminal:` prefix alone is not transferable: it requires a live resource
bound by the current coordinator document. Removing a panel retires the binding,
not SSH. A session that entered native presentation must reattach through a new
native presentation lease, never fall back to the unleased legacy subscription.

Attach uses a dedicated Tauri Channel, not the plugin bus or public screen events.
Each output packet checks the exact document/panel/generation and resource instance
under the same ownership guard as delivery. A staged destination cannot attach.
Detach returns the actor's output-sequence barrier; the destination attaches only
after commit, restoring its screen and registering its listener first. Revoked or
failed sinks retain exact bytes in a bounded buffer without advancing sequence or
replaying accepted packets; full buffers apply SSH channel backpressure. Legacy
unleased attach cannot steal an established private presentation stream.

Write/resize/detach revalidate origin both at admission and actual actor execution.
Admitted effect fences survive IPC receiver loss, queueing and the actual SSH
write; failed queue admission never automatically retries input. This gateway does
not expose hosts, credentials, connection creation/disconnection or arbitrary IPC.
Client disposal only retires its local listener, not a late detach capable of
stealing a successor's stream.

This batch supplies the endpoint and host-private client. Tests exercise a real
local SSH protocol/PTY actor across sink handoff, stale-input rejection, sequence
replay and retained connection. This is not actual native-window or user remote-
server acceptance. Terminal page/settings/provider/resource lifetime integration
remains pending; the terminal window entry stays hidden and general nativeWindows
support is not claimed.

### Terminal renderer services and close replay

`TerminalPageView` is the shared production renderer. Its coordinator wrapper
supplies local services; a window adapter must supply its own read-only terminal
preference source, exact-scoped I/O/event listeners, checkpoint registry and
main-owned UI actions. The explicit preference projection excludes provider
grants, proxy profiles and unrelated writable settings. Parser readiness is
reported after font loading, checkpoint restoration and listener registration,
before attachment; a staged adapter may wait for committed ownership in attach.
View/lease failure must not disconnect the original PTY.

Panel captures carry `checkpoint` versus `move` intent. They cannot share an
in-flight capture across intents: periodic input/scroll saves never authorize a
resource detach to remain held for transfer. Legacy unspecified captures retain
checkpoint semantics. An adapter must still implement commit/rollback of an
actual move; this distinction alone does not enable terminal native windows.

When a remote shell closes while detached, its actor retains queued final bytes
for up to 60 seconds, covering the bounded native handoff. It refuses new remote
input/resize, accepts authorized replay attachment, then performs normal session
cleanup only after successful drain. A rejected sink retains bytes until a valid
attach or expiry; explicit user close still tears down immediately. This is a
bounded in-memory handoff buffer, not persistent terminal-history storage.

### Production terminal native-window adapter

Main keeps a terminal alias on the open workspace tab and projects it separately from the
session title. The satellite sends only `setAlias` and a single line of up to 64 UTF-16 code
units under that tab's lease. An empty alias clears it. A staged, moving or retired renderer
cannot submit edits. Workspace serialization and the public workspace title keep the default
name. Quick access presents the alias and the host name as display text.

Builtin terminal tabs now use the same production renderer in main and satellite
windows. Main binds an existing PTY before first render, publishes explicit
read-only session/preferences, and retains display metadata after shell exit until
tab close. The destination restores its parser before ownership-gated attachment;
a move holds its checkpoint reservation until native commit or rollback. Main
owns disconnect, file/history navigation, clipboard and opted-in command recording.
When suggestions are enabled, main also supplies recent commands for the live session's
host through a leased action. The request has no host, session or limit parameter.
Requests cannot select another host/session or patch unrelated preferences.

The ordinary tab menu exposes native window moves, and satellite tabs compose the
same local workspace/floating frame and native return actions. A selected terminal
interface provider currently blocks outgoing native moves; returning to main is
always allowed. Selection changes while away show an explicit recovery banner,
not a silently substituted provider. General public nativeWindows discovery stays
false.

On Windows a focused terminal routes tab shortcuts through the current window.
The satellite uses its projected bindings and visible local group. Its close
shortcut returns the panel to main under the current lease, like the tab button.
It cannot invoke main workbench commands or disconnect the PTY.

Isolated macOS acceptance used the actual SatelliteApp and a local SSH server:
one authentication and one shell across native roundtrip, partial command input
continued in the destination, ANSI/Chinese/emoji screen retained on return, stale
source input rejected, and test resources cleaned. Physical cross-window pointer
dragging, mixed-DPI Windows/Linux and arbitrary remote servers are not covered by
this acceptance.

A naturally closed, still-open terminal tab retains a transferable render-only
binding. This does not reopen the PTY or grant write/resize authority after exit.

### File-page resource boundary

`SftpPageView` is the shared production file renderer. Its required
`FilePageServices` supplies explicit session/host/file-preference read models,
filesystem operations, workspace/clipboard/search/preview effects, plugin menus,
provider surfaces, native file drops and shortcut routing. The main-only wrapper
provides the existing store/IPC services; a satellite must supply leased services
and must not hydrate writable main stores. Breadcrumb child-folder reads use the
same supplied backend, not an implicit global filesystem. `createFileSystem`
routes every operation through its supplied backend and never retries a rejected
operation through main IPC.

This separation preserves the current main file-page behavior. It does not yet
admit SFTP tabs to native windows: exact native resource registration, effect
fences, scoped actions/provider integration, state handoff and actual SSH/SFTP
window acceptance are still required. Keep the entry hidden until those pieces
are connected; do not substitute a read-only demo for the full file workflow.

### Native file-page renderer

Live file tabs now register an explicit native resource and use the same
`SftpPageView` in main and satellite documents. `FilePageServices` injects
per-call owned/staged targets; staging permits directory reads only. The owner
publishes serializable preferences, source metadata and plugin descriptors;
highlight indexes cross the wire as entry arrays, not JavaScript Maps. Satellites
do not hydrate main stores or gain an arbitrary IPC fallback.

Create, rename, remove, copy and transfer use the scoped native broker. Transfer
origin fences survive the returned task ID through actual worker settlement.
Editor/preview navigation, clipboard, search roots, plugin menu execution and the
real remote-source chooser stay with main. Menu/mount clicks rediscover current
contributions and source authority before execution. Confirmation holds an exact
native interaction, and disposal cleans its dialog and transfer subscriptions.
Only derived source/root metadata is deferred during staging, never user effects.

File view state includes selection, filters, navigation and inline drafts; stable
DOM markers capture supported scroll/focus/caret state. Readiness waits for the
actual listing/error render rather than an empty shell. Main and native file and
terminal pages share `NativeWorkspaceFrame`, not parallel floating chrome.
Selected file-browser interface providers currently stay in main; if one becomes
selected after a move, the satellite provides a return-to-main action. This does
not claim general `viewFactories.nativeWindows` support or complete native
coverage for editor, host-detail, settings or legacy factoryless plugin pages.

Isolated macOS acceptance exercised the actual `SatelliteApp` with a localhost
SSH/SFTP server: explicit window roundtrip retained filter and selection, editor
navigation reached main, old-generation mutation was rejected, and scoped
mkdir/create/rename/copy/upload/download/delete completed. The single successful
SSH authentication was retained and QA hosts/sessions/known-host entries were
cleaned. A separate chooser check reused the existing connection in main. This
is not physical pointer, mixed-DPI, Windows/Linux, FUSE or arbitrary-server
acceptance. A nonblocking transient validation toast during return is tracked for
later polish; it does not prevent ownership transfer or file operations.

### Native text-editor renderer

Editor pages use the production `EditorPageView` with an injected owner boundary.
The main document alone owns the file resource, baseline, conflict checks, undo
history and plugin execution. Native IDs are short, explicitly admitted
`editor-view:<UUID>` identities, not file paths. Satellites receive a private
read model rather than hydrating main editor or plugin stores.

Satellite input is optimistic and batched as ordered source-text patches, with
exact document/version/output-encoding checks before a whole batch is applied.
Save, undo, formatting, encoding and conflict review drain pending input first.
IME commits as one undo transaction and blocks movement while composing. The
handoff capsule contains caret/selection/scroll only; text and history remain
with main, and readiness requires the actual editor or error render. A stale
publication cannot overwrite newer pending input. If an external edit conflicts,
the rejected draft is copied to a separate main-owned recovery document before
movement is allowed; failed recovery retains the local draft and movement fence.
Neither path overwrites the externally changed document.

Only explicitly registered editor models and actions get the larger bounded
JSON-escaped document budget; the general view-state capsule stays at 1 MiB and
queued action data has a separate aggregate bound. SFTP and editor tab menus use
the standard native move actions. Host-detail/settings and factoryless plugin
pages still require their own adapters; this does not enable general native
plugin factories or establish cross-platform pointer/FUSE acceptance.

Isolated macOS acceptance used the actual `SatelliteApp` with local files and a
localhost SSH/SFTP server: dirty buffers survived roundtrips, undo/redo and their
caret focus worked without an extra click, keyboard encoding selection changed
the dirty remote draft to UTF-16 LE and saved bytes decoded identically, and
local edits saved through the native window. Old-generation mutations were
rejected, there was one SSH authentication across both moves, and isolated
hosts/sessions/known-host entries were cleaned. Physical pointer/mixed-DPI,
Windows/Linux and real plugin-formatting/conflict-dialog flows are not covered
by this native-window acceptance; their contract/component tests are separate.

<a id="rule-native-editor-admission"></a>

> !rule-id `native-editor-admission`
>
> Reject unregistered prefixed editors and revoke editor resource registration on reload.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/editor_pages/tests.rs)
>   - !case `prefixes_are_not_admission_and_reload_revokes_registration`

### Native host-detail pages

Builtin host details share `HostPageView` and explicit effect services. Main
registers opaque `host-view:<UUID>` identities, including for long discovery IDs;
registration is independent of prefix recognition and expires on main-document
replacement. The satellite receives only the selected host's display metadata
and forwarding rules, groups and session summaries. Host actions revalidate both
the bound host and its display incarnation; editing, deletion consent, copies,
credentials and terminal/SFTP navigation stay main-owned. An existing normal SSH
session is reused for file navigation, never a forwarding/mount-only session.
Forwarding uses the existing native interaction/effect fences and additionally
checks canonical rule/group ownership against the bound host.

First-party forwarding forms use the same view-state group on both sides, so
in-progress rule/group drafts can travel with the page. Legacy host fields,
host-detail contributors and selected forwarding providers currently keep the
page in main: they have no complete movable draft contract yet. Enabling one
while the page is detached freezes its first-party controls without discarding
the draft and offers return to main. This is an explicit rollout limitation,
not permission to silently omit a contributor or replay singleton activation.
Settings and factoryless plugin pages remain separate rollout work. Physical
pointer/mixed-DPI, Windows/Linux and live SSH/FUSE continuity require separate
acceptance; this adapter does not claim those checks or a general public API.

<a id="rule-native-host-actions"></a>

> !rule-id `native-host-actions`
>
> Admit host effects only against the bound host and closed command grammar, independently of view movement.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/host_pages/tests.rs)
>   - !case `host_actions_cannot_escape_the_bound_host_or_command_grammar`
>   - !case `admission_identity_and_movement_are_independent`

### Settings renderer boundary

`SettingsPageView`, `PreferenceFieldsView` and `PreferenceRowView` use explicit
document-local data/effect services. Main composition retains the real profiles,
consent, plugin providers and specialized settings sections. This extraction does
not admit settings to native windows: every custom section and draft/effect path
must be adapted before exposing that entry; it is not a whole-store IPC proxy.

Specialized preference controls (themes, file icons, host-list defaults, CSS and
updates) also expose owner-independent renderers. Theme/color and host-list
merges remain in the owner so an old displayed snapshot cannot overwrite newer
unrelated values. CSS chooser/export, update installation and diagnostic
navigation are explicit effects. Numeric inputs, custom update-source drafts and
release-note expansion accept document-local view-state hooks; the native
adapter must supply capture-aware hooks instead of recreating singleton stores.
The terminal preview accepts the existing read-only terminal preference source.
Profiles, proxy credentials, storage migration, shortcuts and plugin-provider
sections still require complete adaptation before settings can move natively.

Network settings and route-quality diagnostics use separate display/effect
services. Default/feature/delete actions pass narrow commands and merge against
the current owner snapshot. Credential drafts have a distinct memory-only hook;
they must not enter ordinary layout/view capsules. Profile save replies expose
only credential-error status to the renderer, not a whole settings store. The
main wrapper retains credential persistence and in-flight background guards.
Diagnostics can capture drafts/results and ignore results for changed routes;
this does not yet enable native settings or establish a cross-window secret
handoff implementation.

Settings-profile rendering also uses document-local services: saved application
passes only its identity and the revision captured before consent; updating the
current profile reads portable preferences in the owner after confirmation.
Naming, management and import-preview drafts accept capture-aware state hooks.
Import/export choosers, destructive consent and canonical profile persistence
remain owner effects. This boundary alone does not admit native settings.

Storage settings use an explicit owner snapshot and narrow draft commands, merged
against the owner's current draft so an asynchronous folder chooser cannot
replace unrelated category edits. Selection, review and recovery expansion use
capturable view state; an in-flight chooser/schedule blocks background release.
The owner retains native path validation, migration scheduling/cancellation and
restart consent. Merely reviewing or moving a view never schedules migration.

The keyboard-shortcut editor receives explicit command definitions, preferences,
query and effects. Recorded bindings, advanced-rule drafts and sort/selection
state are capture-ready; rejected saves retain the editor. Command-scoped writes
merge with the owner's current preferences and reject vanished/stale bindings
instead of replacing unrelated shortcuts. Rule presentation helpers are pure,
while routing/actions remain main-owned and retain their existing exports.

Interface-provider selectors, the mount host-detail contributor selector and About
also share owner-independent renderers. Provider views receive only eligible
choice metadata, never the singleton runtime or permission authority. Activation,
fingerprint checks, live workspace persistence and current-owner selection
merges stay in main. Provider activation blocks background release; disclosure
and local-license dialog state can be captured. About external links use named
owner actions, not arbitrary URLs. Plugin security/runtime/configuration sections
and the complete native Settings adapter still remain to be implemented.

Plugin-security and Node-runtime settings have separate read/effect services.
Grant displays and permission descriptions never import activation gates or the
clipboard owner; error copying is an explicit supplied action. Restriction and
revocation still use the main security store. Runtime detect/path/consent/install/
cancel, download event registration and the shared activation decision stay with
the main runtime owner; remounting the renderer displays the same installation
rather than starting another. These boundaries do not move permission/first-use
gates into native views or enable native Settings prematurely.

Plugin configuration, catalogue-source settings and runner recovery also use
explicit display/effect services. Configuration captures the draft together with
its original revision/schema baseline: reading a newer document after remount
must not silently rebase old edits. Backup deletion retains field drafts. Source
trust/deletion consent remains owner-controlled; narrow commands validate the
expected source against the current list, preserving unrelated additions. One
captured source-editor draft is cleared on cancel/save rather than leaking stale
values into the next edit.

Recovery captures the selected owner/page, disclosure and token-qualified
observations, pruning records that no longer exist. A saved record or connected
SSH session is never proof of a running process. SSH acquisition, authentication,
verification and file navigation remain with the main recovery-files owner;
views receive only browse/status/render effects. A future native adapter must
retain that auth/dialog lifecycle or coordinate pending handoff explicitly; a
null satellite dialog is not a complete adapter. These changes still do not
admit Settings to native windows. Full provider presentation, private secret
draft transfer and owner/readiness coordination remain required.

`PreferenceSurfaceView` likewise receives explicit data, current-frame validation
and provider presentation services. Its persistent native `Fields` DOM remains
single-owned when a provider relocates it; an omitted `Fields` is not silently
replaced with a second builtin form. Main keeps the genuine selected/legacy
provider and its authorization/recovery behavior. A native implementation must
supply that presentation contract as well, rather than substituting the builtin
form merely because a provider cannot yet move. Stale/hidden/unmounted frames
retain their read/mutation fences.

<a id="rule-native-settings-draft"></a>

> !rule-id `native-settings-draft`
>
> Keep the private draft on exact transfer; no non-settings or stale lease can read credentials.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/settings_pages/tests.rs)
>   - !case `private_draft_follows_exact_transfer_but_never_public_state`
>   - !case `bounds_reload_and_non_settings_leases_cannot_expose_credentials`
>   - !case `main_secret_reader_requires_main_document_and_current_registered_owner`

### Settings native document contract

The Settings adapter uses the same complete production renderer in main and
satellite documents, including profiles, proxy editing/diagnostics, updates,
storage, shortcuts, sources, plugin configuration/security/runtime and runner
recovery. One persistent main Settings owner retains the writer, real authentication
and consent dialogs, installation, file choosers and navigation across moves.
Closing a Settings origin cancels its pending confirmation; it cannot reopen an
orphan prompt after asynchronous main-window activation.

Ordinary drafts use one bounded nested capture map, retaining unmounted sections
and arbitrary plugin IDs without relaxing the aggregate capsule limits. Navigation
request counters travel with drafts: restoring a view does not clear its search.
Proxy passwords are excluded from capsules, models, layout, descriptors and action
jobs. They use a private exact-lease/staged-target channel backed by zeroizing
native memory. Save jobs carry only the credential action; main retrieves the
private draft after verifying the originating owner. Removal/reload clears native
drafts, and failed flush/restore cannot acknowledge a destination.

Preferences providers use genuine scoped factory attachments and the same
persistent `Fields` contract, never duplicate singleton activation. Selected
factoryless/legacy or non-floating providers remain in main pending their own
presentation adapter; they are not silently replaced by builtin controls.
Preferences schema/snapshot/observe calls are explicitly staging-safe retained
reads, while updates retain committed origin authority through durable commit.
The closed Settings operation grammar has a regression parity check against the
main handlers. External client settings add one closed `connectionClient(method, action)` operation.
The native gateway accepts only the five declared methods and four declared actions.
The main Settings owner uses the existing native executable chooser, persists the
selected path in local-only keys, and presents a native confirmation naming the
client and fixed installer source before any package command or official guide opens.
Install commands use fixed package IDs, explicit interactive prompts and a visible
terminal where required. Connection launch reads the saved path and revalidates it
before passing only the existing protocol arguments. This does not transfer the
client path into portable settings, profiles, host exports or plugin permissions.
Source/test completion does not substitute for isolated production native-window
and credential/authentication roundtrip acceptance.

The toolbar's Open JSON action opens one virtual `settings.json` editor document,
identified by a settings origin and `tunnelde://settings/settings.json`. Repeated
opens focus its current native owner. The standard code editor retains history,
save shortcuts, dirty-close confirmation and native migration. Encoding/file-read
and file-write routes cannot reinterpret this owner document as a filesystem path.
Workspace restoration and enabled draft recovery preserve its explicit origin and
unique identity, including older file checkpoints that omit an origin.

The canonical JSON tree maps every editable built-in preference explicitly under
`general`, `appearance`, `workspace`, `terminal`, `files`, `transfers`, `editor`,
`monitoring`, `shortcuts`, `network`, `updates` or `plugins` in
`lib/prefs/jsonDocument.ts`. `network` retains its existing whole nested value.
`plugins.uiProviders` and `plugins.mountHostDetailsSelection` hold host-owned
selections. Edit each plugin’s own values under **Settings → Plugins → &lt;plugin name&gt;**.
Legacy flat drafts and non-overlapping mixed drafts are accepted. Unknown groups,
unknown fields and duplicate canonical/legacy aliases are rejected. A successful
legacy save rewrites the document into the canonical tree. Partial documents omit
unchanged preferences.

JSON saves map tree leaves back to owner keys and send only preferences changed
from the editor baseline through `updateJson`. Object-valued preferences are atomic
leaves, preserving empty objects, arrays and literal map IDs containing dots. The
ordered native settings writer checks those original values before applying
existing settings validation. Unrelated current values survive. Rejected saves
retain text and errors, typing during a save remains dirty, and normalization uses
the committed response before any later optimistic overlay. Conflict review reads
the current settings owner. Reload requires a current comparison, and explicit
replacement carries only the original edited keys onto the reviewed baseline.
A rejected native text patch retains its local draft and movement fence when a
settings document cannot be recovered without replacing the canonical draft.

<a id="rule-settings-json-editor"></a>

> !rule-id `settings-json-editor`
>
> Open one virtual settings editor with an explicit grouped tree, accept non-overlapping legacy drafts, reject unknown paths and duplicate aliases, and preserve atomic owner diffs, origin, drafts and validation across saves, conflicts and presentation changes.
>
> - !check [web-tests](../../../../tests/lib/prefs/jsonDocument.test.ts)
>   - !case `round-trips every editable preference under an explicit namespace`
>   - !case `preserves literal map IDs and empty values`
>   - !case `rejects unknown groups and fields and duplicate aliases`
>
> - !check [web-tests](../../../../tests/store/preferences/settingsJsonEditor.test.ts)
>   - !case `migrates a recovered flat draft to the tree while preserving owner conflicts`
>   - !case `rewrites successful legacy saves as grouped JSON and preserves structured formatting`
>   - !case `saves plugin host choices under plugins and rejects duplicate aliases before writing`
>   - !case `opens one virtual settings document and focuses duplicates while retaining edits and history`
>   - !case `saves a baseline diff through the settings owner and preserves unrelated current preferences`
>   - !case `includes navigation depth in JSON snapshots and checks its original value on save`
>   - !case `keeps rejected owner validation drafts and permits correction and retry`
>   - !case `coalesces saves and keeps typing during a pending save dirty against its submitted baseline`
>   - !case `uses the committed normalization before a later optimistic edit overlays the settings store`
>   - !case `rejects stale settings edits and explicitly replaces only edited keys after a fresh review`
>   - !case `fences a replaced generation from pending save completion and stale comparison actions`
>   - !case `confirms dirty close and restores the unique settings origin from workspace and persisted draft`
>   - !case `persists and reloads draft recovery with the settings source and virtual identity`
>
> - !check [web-tests](../../../../tests/features/settings/runtime/SettingsJsonOpen.test.ts)
>   - !case `focuses the existing native editor owner while preserving its hidden main tab and draft`
>
> - !check [web-tests](../../../../tests/features/settings/window/SettingsWindowContent.test.tsx)
>   - !case `opens JSON through the native Settings owner action without a renderer-local dialog`
>
> - !check [web-tests](../../../../tests/features/editor/components/EditorPage.test.tsx)
>   - !case `uses the production code editor and save shortcut for the virtual settings document`
>
> - !check [web-tests](../../../../tests/features/editor/components/EditorConflictDialog.test.tsx)
>   - !case `reviews settings through the current owner snapshot and rejects a stale reload without file IO`
>
> - !check [web-tests](../../../../tests/features/editor/runtime/editorWindow.test.tsx)
>   - !case `saves a migrated settings-origin document through its owner and retains origin on restoration`
>   - !case `retains a rejected settings satellite draft and movement fence without creating a local-file recovery`
>
> - !check [rust-tests](../../../../src-tauri/src/services/settings/patch_tests.rs)
>   - !case `json_editor_checks_original_changed_keys_and_preserves_other_preferences`
>   - !case `json_editor_accepts_json_number_roundtrips_in_original_values`
>   - !case `json_editor_rejects_unknown_private_missing_baseline_and_invalid_values`
>
> - !check [rust-tests](../../../../src-tauri/src/services/editor/recovery/tests.rs)
>   - !case `settings_drafts_retain_virtual_origin_and_reject_file_targets`
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/actions/settings/tests.rs)
>   - !case `open_json_is_a_closed_argument_free_owner_action`
>
> !manual-reason Component and adapter tests cannot establish real operating-system window focus and native shortcut delivery.
>
> !manual-acceptance Open JSON from main and native Settings, type a draft, move the editor to a native window and back, reopen to focus it, save through the keyboard shortcut, and verify rejected settings retain the draft and dirty-close confirmation.

Isolated macOS acceptance uses the production SatelliteApp and complete Settings
body: builtin and genuine preferences factory roundtrips, retained provider draft,
main-owned reset confirmation cancellation, native import chooser cancellation,
and a committed preference update were exercised. The singleton activates once
and isolated plugin/session/host resources are cleaned. A proxy password draft
also survives a builtin roundtrip without appearing in its capsule; no credential
was saved to the OS keychain. All categories render in the independent window.
This does not prove actual SSH recovery authentication, Windows/Linux or physical
pointer/mixed-DPI behavior. Factory preferences are admitted by exact renderer
identity, not the sidebar-only `factoryOwner` contract.


<a id="rule-native-settings-actions"></a>

> !rule-id `native-settings-actions`
>
> Keep settings actions in the closed grammar; obtain secrets privately and reject injected plaintext or a replaced owner.
>
> - !check [web-tests](../../../../tests/features/settings/window/SettingsWindowGrammar.test.ts)
>   - !case `keeps every main Settings handler in the closed native grammar`
>
> - !check [web-tests](../../../../tests/features/settings/window/SettingsWindowOwnerActions.test.ts)
>   - !case `obtains password only from the private owner reader, not the action job`
>   - !case `rejects injected plaintext fields rather than treating the action as credential authority`
>   - !case `rejects a closed or replaced owner after an in-flight private read`

### Native host metadata mutations

Committed native plugin views may call `hosts.routes.save` and `hosts.setFields`
with the existing `hosts.read` and `hosts.write` grants. These are explicit
retained effects, never staging-safe calls. Public v1 request/response shapes,
route revisions (including host incarnation), and plugin-scoped field schema/CAS
validation are unchanged. Host CRUD admission is described separately below;
credentials, imports and SSH creation are not implicitly admitted, and
`viewFactories.nativeWindows` remains false.

The dispatcher captures the exact process-local origin before spawning a bounded
worker. A shared fenced admission loop acquires origin -> policy -> optional
package/schema -> database using nonblocking DB attempts. Every unsuccessful
attempt releases all guards before sleeping; reload, view retirement, provider
selection change, cancellation or grant revocation can therefore reject queued
work without waiting for the busy database. The actual durable transaction runs
under the original authority, consumes input once and retains cancellation commit
semantics. SQL/domain errors are final, not a reason to replay an uncertain write.
Events and log publication happen only after a successful mutation, outside the
ownership transaction. Snapshot-only field reads retain their staging-safe
restoration behavior. Non-native transports keep their existing authorization.

Regression tests exercise real database contention, origin retirement before DB
unlock, revocation/cancellation, exactly-once final effects, route revisions and
field package/schema/CAS behavior. These tests do not claim physical drag,
cross-platform GUI or real SSH/FUSE acceptance.

### Native plugin host and group management

Committed views may use the existing `hosts.write` grant for
`hosts.create/update/delete/markUsed/reorder` and `groups.create/update/delete`,
without an additional `hosts.read` requirement or changed wire shapes. They are
not staging snapshots: restoring targets, wrong documents and retired origins
cannot mutate. The move fence lasts until actual work settles.

The transport injects write admission into the original `services::hosts` rather
than duplicating CRUD. An independent four-slot bounded worker rechecks original
origin, policy, runtime generation and cancellation commit immediately before the
DB operation, releasing all preceding locks between busy-DB attempts. Original
transactions retain rollback, route removal and credential lifecycle behavior.
Only after commit and admission-lock release do SSH rename, audit, credential
cleanup scheduling and one invalidation execute. Failures neither publish nor
replay; cancellation after admission stops delivery, not accepted cleanup. This
adds no new CAS semantics to existing full-replacement updates and admits no
import, credential or SSH-creation APIs.

### Durable native preference commit and publication

`preferences.update` no longer wraps a blocking DB wait in an origin lock.
Each nonblocking attempt admits original origin -> policy -> DB, releasing all
preceding guards on contention so retirement, revocation or cancellation can
reject the final commit waiter before DB unlock. After durable success, DB is
released before memory/revision publication under the same origin/policy boundary.
The ordered settings writer spans preparation, commit and publication, so the
next writer cannot read stale memory. Cancellation after admission cannot split
publication; domain/publication failures are never replayed. Window work,
credential cleanup and notifications still finish outside these guards. Frozen
preference contracts, revision checks and the staging write prohibition remain.

### Native resource RPC admission

Committed native views now share one closed call catalogue with the native
frontend gateway. `CallPolicy` still decides staging admission and whether a
request is retained through settlement; each domain adapter now rechecks the
original document/token/lease at the actual effect boundary as well. The
expanded retained classes cover file content handles, local and SFTP reads and
writes, transfers, sessions and terminal I/O, forwarding start/stop and batches,
runner/task process control, tools, secrets/configuration/storage, settings and
profile commits, contribution registries, logs/events, monitoring, and resource
release. `files.content.observe` remains a staging-safe read; `monitor.kill` is
committed-only.

Remote SFTP list/resolve/read helpers and transfer workers accept an explicit
check callback rather than trusting an earlier admission. File-content prepare,
open/read/close, secret keyring work, runner launch, task input/cancel and tool
invocation all retain the originating native authority through their worker or
platform operation. Forwarding uses the captured origin through preparation and
commit, while settings/profile writes recheck it inside the ordered writer and
fenced database admission. Configuration and plugin storage repeat origin checks
before and after their bounded workers. Registry-style contributions recheck
after publication rather than emitting a result from a retired view.

These changes preserve frozen public v1 request/response shapes and the
existing permissions. `resources.identify` and `resources.snapshot` share the
staging-safe policy; `resources.release` remains committed-only. After resolving
a resource, release must recheck the exact view and request before disposal, and
keep the native worker scopes through delayed mount admission and cleanup.
Cancellation before admission prevents disposal; after admission it suppresses
delivery without interrupting cleanup. This does not admit arbitrary raw invoke,
expand legacy view support beyond opt-in, or establish physical input and
installed SSH/FUSE acceptance.

Native declarative chat and mount blocks use the same exact view token and
target as their renderer. Staged views may read their session/host projections
but cannot run mount or chat effects. After commit, mount calls use the closed
native call gateway; chat render/run use the declarative owner gateway. The
connection prompt stays in the main document so credentials and host-key review
never enter the satellite. The main-owned dialog reauthorizes the original
native origin before returning a session summary. Closing or retiring the view
rejects late dialog, render and run replies; already-admitted cleanup keeps its
effect fence. This does not claim complete legacy renderer or cross-platform
input acceptance.

<a id="rule-native-resource-rpc"></a>

> !rule-id `native-resource-rpc`
>
> Use dedicated native document requests; cancel late reservations, retire every attachment and reject former owners, and stop cancelled releases before disposal without interrupting admitted cleanup.
>
> - !check [web-tests](../../../../tests/lib/panels/native/nativePluginViewClient.test.ts)
>   - !case `uses only the dedicated native document gateway, with no raw IPC or singleton activation secret`
>   - !case `cancels a late reservation without dispatch when caller abort wins`
>   - !case `disposal cancels active calls, closes attachments exactly once and discards late results`
>
> - !check [rust-tests](../../../../src-tauri/src/plugins/runtime/lifecycle/rpc.rs)
>   - !case `native_release_never_polls_disposal_after_request_cancellation`
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/plugin_views/tests/ownership.rs)
>   - !case `staged_resource_reads_are_admitted_but_release_requires_commit`

### Native chat lifecycle ownership

Native declarative chat render/run and target discovery use the exact view token
and a closed native call gateway. Chat configuration, execution-target editing
and connection prompts stay in the main document. The satellite submits only a
bounded display/command context and receives an applied marker plus a fresh
render; edited API keys, picker results and session choices never return to it.
Rust reauthorizes the original native origin before merging the main-owned edit
into the exact plugin command and again before acknowledging success. Closing or
retiring the view rejects late dialog, render and run replies. This does not make
factoryless/legacy renderers movable or close the remaining platform acceptance
items.

<a id="rule-native-chat-owner"></a>

> !rule-id `native-chat-owner`
>
> Use the reviewed main-window connection and edited dialog response without forwarding credentials or running an unowned editor.
>
> - !check [web-tests](../../../../tests/app/plugins/PluginChatConnectHost.test.tsx)
>   - !case `replies with the reviewed main-window session and never forwards credentials`
>
> - !check [web-tests](../../../../tests/app/plugins/PluginChatDialogHost.test.tsx)
>   - !case `returns only the edited main-window config to the native command bridge`
>   - !case `rejects a dialog for a plugin that is not running without mounting an editor`

<a id="rule-native-chat-mode"></a>

> !rule-id `native-chat-mode`
>
> Bind readiness and initialization to the selected target and permission mode; do not dispatch Enter first or lose the draft.
>
> - !check [web-tests](../../../../tests/features/plugins/chat/components/PluginChatInitialization.test.tsx)
>   - !case `requires initialization for the selected permission mode and sends that mode to the plugin`
>   - !case `shows initialization instead of Send, blocks Enter, then preserves the draft for a verified target`

### Installed-build lifecycle diagnostics

Startup logs include the package version, exact Git commit (`build_sha`) and a
tracked-file dirty marker (`build_dirty`). Panel move logs correlate
`move_id`, `offer_id`, panel ID, source/target window, previous/committed
generation and cancellation reason. Pointer-drag logs use a separate
non-authoritative `drag_trace_id`; the native drag token is never logged.
Native drop resolution records the cursor coordinate space, cursor position,
resolved target and registered window scale factors. The About page can copy a
redacted native snapshot containing the same build, window, panel, monitor,
pending-move and drag-trace fields for an acceptance report.

These fields make installed-build recurrence reports attributable to one source
snapshot and one move/drag attempt. Documents, panel contents, credentials,
activation tokens and pointer grants remain outside the trace. Automated tests
still do not replace physical Windows/Linux, multi-display or mixed-DPI
acceptance.

## Panel entry points and floating tab-strip dragging

When the main window releases its WebView in the background, startup must check both the native
lease and the resource descriptor for the current document. If a terminal, file, editor, host detail
or settings page retains its lease but loses its descriptor, rebind through its existing native
command before publishing snapshots and read models. A surviving lease alone cannot skip binding;
do not remove and recreate the panel to restore rendering. Already bound satellite owners remain
unchanged. Terminals prefer the final background checkpoint captured after draining and detaching
the output stream over an older periodic panel checkpoint, preserving the latest screen and parser
state. Regression coverage must include remounting with surviving leases and invalidated descriptors,
as well as final checkpoint precedence.

Files, monitoring and process management are peer session workspace panels, accessible from host
details and the terminal toolbar. Host menus also expose monitoring. Reuse an eligible ordinary
session and use the shared connection navigation for post-connect destinations; do not borrow
forwarding-only sessions. Closing a connection clears related tabs. Hidden process pages suspend
sampling without disconnecting SSH. Process management reuses the existing list, filters, sorting
and termination confirmation instead of maintaining a second business implementation.

Blank areas of a floating group's tab strip drag the window using the shared geometry control.
Tabs, buttons and inputs do not start background dragging. The existing keyboard drag handle remains
available. Release commits position; Escape or pointer cancellation rolls back. Moving the window
must not remount its content.

<a id="rule-retained-panel-drag"></a>

> !rule-id `retained-panel-drag`
>
> Preserve a suspended panel location, keep at most one panel slot and do not guess the drop target after a native geometry error.
>
> - !check [web-tests](../../../../tests/lib/panels/local/localPanelWorkspace.test.ts)
>   - !case `keeps every panel exactly once and prunes empty split branches under repeated presentation changes`
>   - !case `hides without deleting slots or split geometry and reveal restores the exact group`
>
> - !check [web-tests](../../../../tests/lib/panels/presentation/sourcePanelPresentation.test.ts)
>   - !case `hide retains floating/group location and metadata while reveal or set changes only source presentation`
>
> - !check [web-tests](../../../../tests/lib/panels/native/panelWindowDrag.test.ts)
>   - !case `never guesses outside on a native geometry error and reports the failure`
>   - !case `retires late grants after teardown and never moves after a late hit-test reply`
>   - !case `does not opt an unsupported panel into native movement`

<a id="rule-titlebar-controls"></a>

> !rule-id `titlebar-controls`
>
> Drag empty tab space without intercepting native window control actions.
>
> - !check [web-tests](../../../../tests/components/layout/WindowTitleBar.test.tsx)
>   - !case `allows dragging and double click on empty tab space while buttons keep their own actions`
>   - !case `drags an empty group header while fixed group action buttons stay interactive`
>   - !case `keeps native macOS traffic lights and supports dragging the existing tab row`
