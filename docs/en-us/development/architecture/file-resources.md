# File read and preview lifetimes

The editor and built-in/provider previews share host-owned read lifetimes under
`src/lib/files/resources/`. `target.ts` captures immutable request coordinates;
`read.ts` adapts text reads; `preview.ts` owns native preview tickets and bounded
text assembly. They reuse the extension runtime's `ResourceScope` implementation.
They do not define a second cancellation engine or add public plugin methods.

A target preserves the exact path and either local access or an explicit SSH
session ID. It is not a canonical file identity, alias resolver, permission grant,
snapshot, or authority to delete a file. Mutating a caller's source object cannot
retarget an already requested read.

Disposal stops delivery and requests cancellation. Native IPC may still be in
flight; its scope reservation stays occupied until the actual promise settles.
Consumers also fence results against the current document or preview activation.
Closing a view never implies that a filesystem write stopped or rolled back.

<a id="rule-file-read-lifetime"></a>

> !rule-id `file-read-lifetime`
>
> Read the exact file and session, release tickets on cancellation and late admission, and never deliver partial failed reads.
>
> - !check [web-tests](../../../../tests/lib/files/resources/fileReadResources.test.ts)
>   - !case `captures the exact session and path and retains unsettled IPC after cancellation`
>   - !case `releases a native ticket both before registration and after a late open`
>   - !case `releases failed range reads and does not deliver partial text`

## Directory tree reads

Expansion uses the file page’s existing local or remote listing service. Each tree can have
two pending branch reads. The page shares in-flight reads by source and path with prefetch,
and ignores results from an earlier refresh or a different session. Expanding a branch leaves
navigation history and file selection intact. Only tree visibility is a saved view preference.

## Preview ownership

Local preview ranges, built-in text previews and plugin local text reads use the
shared native reader in `src-tauri/src/services/files/read/`. It resolves intentional
aliases, then opens a regular file with platform flags that reject final symlink,
reparse and special-file replacements. It retains the opened handle and serializes
seek/read pairs. Windows readers permit an existing log writer to continue writing;
the editor's more restrictive publication handles remain separate. Ancestor path
resolution still follows the OS and does not establish a filesystem sandbox.

At most eight native read/open workers may be queued or running together, shared
by local blocking IO and remote protocol IO.
Capacity belongs to the worker until it exits, even when its async caller times out
or closes. Cancelled queued workers skip IO; a reader waiting for its cursor lock
checks cancellation again after acquiring the lock. Already running filesystem IO
can still finish. Saturation returns an explicit busy error without queuing more
work. One byte read is bounded to 32 MiB, preserving existing whole-image previews;
HTTP ranges remain capped at 1 MiB. Text-prefix reads retain the caller's existing
limits and read one extra byte to detect oversize input. Files may change through
other writers: these handles do not promise a consistent immutable snapshot.

The native service itself grants no plugin authority. The separate public content
resource boundary below owns its permissions, lifetime and bounded transport.

Remote previews use the same source service, with a dedicated read-only SFTP
channel and opened handle. Each READ carries an explicit offset and exact bounded
length; there is no mutable prefetched cursor. Short replies continue from the
returned byte count, without reading beyond the requested range. The service
honors negotiated packet/read limits, rejects empty or oversized DATA replies,
and validates the opened handle's regular-file type and reported size.

Cancelling a caller keeps its actual worker reservation until the pending protocol
request settles; it then skips subsequent requests and discards delivery. A late
OPEN acknowledgement closes its abandoned channel. A read error or whole-read
deadline closes only this dedicated channel before releasing admission. This
preserves the user's parent SSH connection. At most 64 source channels, including
pending opens and retained workers, may exist. Opens are bounded to 15 seconds,
individual replies to 15 seconds, and whole reads to 30 seconds.

SFTP v3 does not provide local `O_NOFOLLOW` guarantees or control over a server's
blocked filesystem operations. Closing a channel requests remote resource release;
it does not prove that server-side OS IO stopped. These sources pin handles, not
immutable file contents, and grant no authority independently of the public resource boundary.

Each provider preview gets a fresh host-generated ticket ID. Closing while native
provider discovery is pending requests early close; a late successful open is
closed again because registration can happen after the early request. Cleanup
always uses the requested ID, never an unvalidated returned ID. Normal successful
opens retain the ticket until the view closes or its renderer fails.

Before reading, the adapter checks the returned ID, selected renderer and safe
integer size against native renderer limits: text/Markdown 2 MiB, images 32 MiB,
PDF 128 MiB and audio/video 1 TiB. Text uses at most 1 MiB per range, assembles one
bounded buffer and validates UTF-8 and NUL bytes. Open, metadata, range, decoding,
PDF and media errors start immediate ticket cleanup. Retry uses a new ticket.
Changing language does not reopen a working preview.

These retained file handles do not promise an immutable filesystem snapshot. The
existing native preview registry, I/O limits and remote-session checks remain
authoritative. A cleanup request does not prove native cleanup succeeded.

<a id="rule-preview-native-handle"></a>

> !rule-id `preview-native-handle`
>
> Promote the staged preview handle without reopening; retire previous owners and keep ticket metadata private.
>
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/preview/tests.rs)
>   - !case `staged_handle_promotes_without_reopening_and_previous_owner_loses_access`
>   - !case `cancellation_reload_replacement_and_aba_never_revive_handles`
>   - !case `target_is_exact_and_ticket_metadata_never_appears_in_snapshot`

## Editor requests

Unsaved editor draft recovery is enabled by default on each device. Fresh settings,
older settings that omit `editorDraftRecovery`, and full or field resets use `true`
in native and frontend defaults. Stored boolean choices survive loading,
sanitization, unrelated updates and restart, including an explicit `false`.
The device preference stays outside exported settings, profiles and the public
preference schema. Recovery stores file text and baselines in the application
database without encryption. Turning it off atomically removes recovery records.

<a id="rule-editor-draft-recovery-default"></a>

> !rule-id `editor-draft-recovery-default`
>
> Default draft recovery on for fresh, missing and reset preferences, preserve stored boolean choices, and honor opt-out before writing drafts.
>
> - !check [rust-tests](../../../../src-tauri/src/db/settings/tests.rs)
>   - !case `draft_recovery_defaults_on_and_preserves_saved_choices_after_reopen`
> - !check [rust-tests](../../../../src-tauri/src/services/settings/patch_tests.rs)
>   - !case `unrelated_preference_updates_preserve_explicit_draft_recovery_opt_out`
> - !check [rust-tests](../../../../src-tauri/src/services/settings/repository_tests.rs)
>   - !case `opting_out_clears_recovery_atomically_and_companion_failure_retains_it`
> - !check [rust-tests](../../../../src-tauri/src/services/editor/recovery/tests.rs)
>   - !case `reopens_checkpoint_after_database_exit_without_writing_original`
>   - !case `opt_out_blocks_saves_and_stale_writers_cannot_revive_deleted_drafts`
> - !check [web-tests](../../../../tests/features/settings/SettingsPage.test.tsx)
>   - !case `offers default-on draft recovery with storage disclosure, opt-out and reset`
> - !check [web-tests](../../../../tests/lib/session/lifecycle/useWindowCloseGuard.test.tsx)
>   - !case `awaits default recovery before approving a close, and retains the window if it fails`
>   - !case `retains drafts on cancel and repeated close then approves only an explicit discard`
> - !check [web-tests](../../../../tests/store/preferences/settings.test.ts)
>   - !case `starts with draft recovery enabled and uses it for fallback reset`
>   - !case `preserves existing preferences when new platform defaults are loaded or another preference changes`

Opening, closing, disconnecting or superseding a read invalidates its delivery.
Concurrent reconnects follow the latest explicit intent. An interrupted initial
load records that no baseline was read; reconnect can then fill the document
without a false conflict or an endless loading state. Text typed while disconnected
is retained. A previously loaded draft still requires explicit review when the
remote baseline changes. Older in-memory checkpoints infer baseline availability
from their existing loading/error fields.

Save coalescing binds a document generation and exact promise. A replaced document's
old write cannot block a new save, clear its pending operation, update its baseline
or emit a stale error. Typing while saving remains dirty. An in-flight write is not
cancelled, replayed or rolled back when the document is replaced. Existing native
baseline checks remain necessary; this lifetime layer is not a write transaction.

Local editor saves and retained staging cleanup share four actual-worker slots,
independent of the eight reader slots. Admission occurs before dispatch to the
blocking pool. Excess calls fail with `editor.saveBusy` before file IO; the caller
keeps its draft and may retry after current operations finish. A cancelled caller
does not release a running or queued worker's slot. Pool-queued cancelled jobs
skip IO; started saves recheck cancellation after the path lock and before
publication. Cleanup admitted on a worker finishes its safe transaction even if
its delivery is cancelled. A published save still sends its committed change
notification; cancellation cannot roll it back. Worker failures return
`editor.saveWorkerFailed`, with domain/stage diagnostics in application logs.
This budget does not forcibly interrupt OS IO or settle remote write side effects.

Remote editor saves and retained staging cleanup have a separate four-worker
budget, acquired before opening SFTP channels. `editor.remoteSaveBusy` rejects
excess work while preserving the draft; unexpected worker termination returns
`editor.remoteSaveWorkerFailed`. The owned worker retains its path lock and
cleanup reservation after the caller stops waiting. Cancellation is checked after
waiting for the path lock and before staging/publication. An acknowledged owner
marker allows safe staging cleanup even when the caller has disappeared.

Publication admission and cancellation have one atomic winner. After admission,
the worker waits for the rename result and safe cleanup, without retrying or
rolling back that rename because delivery was cancelled. An acknowledged save
emits its file-change notification on the worker exactly once; IPC routing does
not emit it again. No-op saves reconcile observers without requiring replacement
support from the server. A cancelled cleanup caller also leaves its admitted
cleanup worker running until the transaction settles.

Local plugin saves use the same runtime, exact request and client admission fence
as remote saves. Blocking workers recheck after acquiring the path lock and after
scoped target/hash validation. Cancellation and publication admission have one
winner, including no-op reconciliation. No filesystem IO runs under the policy
lock; after admission, the atomic filesystem replacement and cleanup settle even
if the caller is cancelled or the plugin is stopped. Admission does not provide
filesystem compare-and-swap against unrelated processes.

Remote plugin saves recheck the exact runtime grant, client/request lifetime and
SSH connection after the path-lock wait, before staging and at publication
admission. Scoped AI/MCP writes retain the approved canonical path, original path
alias, authorized root alias and content digest on the worker, and re-resolve them
before admission. Cancelling an exact tool request also fences its admitted worker
even before the caller task processes its cancellation. The final synchronous
runtime/client gate orders admission against revocation; no policy lock spans
network IO. After admission the asynchronous rename and safe cleanup settle once,
and an acknowledged publication still notifies observers if delivery is cancelled.

These bounds concern client worker lifetime and publication admission. SFTP
timeouts and lost replies do not prove that server-side work stopped. Network
path validation and rename are separate server operations, not compare-and-swap;
external processes may race them. This does not add a public write transaction API.

Remote editor recovery persists a versioned generation and operation intent with
SQLite FULL durability before creation, serialized staging mutations and final
publication. Terminal replies settle the corresponding intent. Transport errors
and timeouts retain an unknown result; neither missing paths nor matching bytes
settle it. Cleanup and subsequent saves of that remote target are blocked while
its result is unknown. Old records without receipts are preserved conservatively.
Recovery reloads the current record after reservation, and stale revisions cannot
overwrite or resurrect retired journals. The host allows 128 retained records;
capacity exhaustion rejects a new save before remote mutation.

Remote saves separate the 30-second foreground response deadline from a
five-minute absolute observation horizon. Foreground expiry or caller cancellation
exposes the original pending operation and cancels publication which has not yet
been admitted. The same owned worker keeps its existing four-slot remote write
budget, path lock, journal reservation and reply receiver until it settles or the
observation horizon expires. Late terminal replies settle the original generation;
an already admitted publication notifies once. The host does not replay the save
or create another observer per request. Horizon expiry retains durable unknown
intent and releases client resources; it still does not prove server work stopped.
Transfer publication retains its independent ten-second deadline.

This is the conservative SFTP recovery floor. Automatic resolution of missing
replies after process loss requires separate server operation fencing or durable
receipts. It does not silently install a helper, retry a rename or authorize
recursive cleanup. Acknowledged publication notifies once even if recording the
terminal receipt fails locally; the unknown recovery record is retained.

The stable editor APIs and experimental buffer compare-and-swap contracts are
unchanged. File mutation ownership, durable write settlement, cross-source moves
and a complete shared file data/subscription contract remain separate work.

## Public read-only content resources (experimental)

The `files.content` API provides bytes to ordinary frontend or stdio plugins without
host preview ticket IDs or an implicit SSH target. `prepare` takes an explicit
`{source:{kind:"local"},path}` or `{source:{kind:"remote",sessionId},path}` and
checks only the corresponding `fs.read` or `sftp.read` grant. Paths are absolute.
Preparation reserves an empty descriptor for 20 seconds and performs no file IO.
`open` claims its returned `contentId` exactly once. The SDK knows this ID before
IO starts, so cancellation can close it even if the open response is lost. A close
that overtakes open removes its prerequisite; a late success cannot reinstall it.
Unknown preparation responses own no file or channel and expire.

`read` accepts safe integer byte offsets and lengths from 1 to 49152, clamped at
the opened size. Results contain canonical base64, decoded byte count and EOF.
The SDK validates these fields and returns `Uint8Array`. The opened size must fit
JavaScript's safe integer range. Handles pin file identity, not an immutable content
snapshot; truncation or modification can change or fail subsequent reads.

Use `createFileContentClient` from `sdk/files/content/client.mjs`. Pass an owner
`AbortSignal` to `open`; aborting that owner or calling the returned `close()`
retires the resource. Each client and host runtime permit eight handles; the host
permits 64 in total, sharing the native eight-worker IO admission. Reads renew a
60-second idle lease; `observe` and `subscribe` observe lifetime and do not renew it
or watch filesystem changes. Deadlines reject operations immediately; a single
host sweeper reclaims idle handles within the next second. Close is idempotent.
Native worker permits remain held until actual IO settles after cancellation.

Descriptors and opened sources participate in `resources.snapshot`,
`resources.identify({kind:"fileContent",id:contentId})` and `resources.release`.
Every operation checks runtime ownership independently of IDs. Runtime stop,
permission revocation and restricted mode retire its handles. Releasing an opened
resource may report `cancellationRequested`: retiring a dedicated SFTP channel or
local handle is not proof of stopping already-running OS IO. Parent SSH connections
remain intact. Scoped AI tool allowlists are unchanged pending separate handle and
path-scope contracts. Public preview lifecycle and presentation have their own
[experimental contract](../plugins/files/file-preview.md); mutation transactions remain
separate work. These methods do not expand the stable API set.

<a id="rule-public-file-content"></a>

> !rule-id `public-file-content`
>
> Validate native file content responses and bounded SDK segments against the declared contract.
>
> - !check [file-content-contract](../../../../scripts/ci/contracts/check-file-content-contract.mjs)

## Private native file-page resource boundary

The coordinator explicitly binds a file page to existing user-managed SSH
sessions and/or the local filesystem. A `files:`/`sftp:` panel name alone grants
nothing. Native code captures the original session identity; descriptors expose
only the panel ID and whether its provider permits outgoing moves.

The private `panel_window_files` broker currently supports directory/home reads,
mkdir, empty-file creation, removal, atomic rename, copy and cross-source transfers. Reads require the exact
owned lease or live staged destination; staged destinations cannot mutate. A
source-set change or coordinator reload retires earlier bindings. Actual workers,
not reply receivers, retain mutation fences through settlement; bounded local
workers and remote dispatch recheck the originating authority. Late reads and
disposed renderer replies cannot update a replacement view.

Copy/transfers reuse the existing journaled worker, scheduler, conflict checks,
recovery ownership and progress events. Both endpoints must belong to the bound
source set. The actual worker and its original mutation observations retain the
origin after returning a task ID or losing delivery; recheck after scheduler waits
and before new mutation dispatch. Pending/unacknowledged effects keep the move
fence rather than reporting a clean finish. The filesystem renderer adapter reads
its current staged/owned target on every call, including after promotion; editor
and OS-open effects must be supplied explicitly by their owner.

SFTP data channels pipeline bounded range requests. The SSH receive window is
16 MiB, matching the transfer planner's maximum of 64 reads near 256 KiB each,
which reduces receive-window stalls on higher-latency downloads. The request
count and transfer scheduler remain bounded, limiting in-flight data to the
planned request budget. SSH TCP sockets enable
`TCP_NODELAY` so small trailing SSH packets do not wait for Nagle coalescing.

For optimized transfers of at least 8 MiB with compatible absolute remote paths,
the SSH exec worker can send raw 1 MiB ranges even when compression is disabled.
Large-transfer workers allow at most 16 concurrent requests. A worker startup
failure falls back to SFTP for file data. For durable single-file replacements
between local and remote storage, the worker can also compare same-offset SHA-256
blocks and reuse matching destination bytes. Upload reuse writes the verified buffer into
staging and requires an explicit reply under the original mutation observation.
Downloads compare a remote source digest locally. A miss sends the source block,
and eight consecutive misses suspend new probes. Blocks below 64 KiB skip probing.
All logical bytes consume throttle credit. Unsupported workers use the SFTP range
path before file data is sent. An uncertain write leaves the window pending for recovery.

Optimized durable directory copies without replacement automatically raise the
default concurrency from four to eight when at least eight children are present. Explicit concurrency
settings remain authoritative. Eligible files up to 120 KiB are grouped into
bounded USTAR batches carried by the authenticated SSH exec channel, avoiding a
separate SFTP data round trip for each small file. The worker only fills
already-created staging files. Missing Python support, incompatible remote
paths, bandwidth limits and other unsupported cases fall back to the existing
range pipeline. Journal checkpoints, cancellation, source verification and
publication remain owned by the ordinary transfer worker.

This boundary does not yet expose native file-page presentation. Text editing,
provider/action integration and end-to-end SFTP handoff remain
separate integration work. Keep the existing main-window workflow available;
do not advertise complete native file-page support based on resource tests.

<a id="rule-native-file-page"></a>

> !rule-id `native-file-page`
>
> Enforce an acknowledged tab and exact session before file owner effects; reject forged paths and stale contribution identities.
>
> - !check [web-tests](../../../../tests/features/sftp/runtime/fileWindowActions.test.ts)
>   - !case `requires a live acknowledged file tab before any owner effect`
>   - !case `rejects unbound and dedicated sessions before opening editor or showing main`
>   - !case `rediscovers plugin menu authority rather than executing a supplied stale fingerprint`
>   - !case `does not accept a forged local launch path or foreign clipboard source`

## File operation undo

The built-in file browser records same-source moves, renames and deletions in a
host-owned durable undo stack. The toolbar history button, file-list context menu and Ctrl/Cmd+Z restore the latest
operation for the selected filesystem. Ctrl/Cmd+Shift+Z (also Ctrl+Y on Windows/Linux)
redoes the earliest undone operation. A new move or deletion discards fully undone
redo records; partial or uncertain operations must settle first. Local history survives application restart.
Remote history is keyed by host, address and SSH server key, so reconnecting to the
same destination can restore it. A different server identity cannot reuse it.

Deletion retains the entry centrally under the application data `file-undo` directory
for local files or `~/.tunnelde/file-undo` on the remote server. Each record has its own
unique directory, created with owner-only access (0700 on POSIX/SFTP) and validated
before retaining bytes; an existing public record directory is rejected. Local Windows
directories inherit the application-data ACL. A retention root and its ancestors cannot be moved or deleted by the
file browser. Cross-filesystem/server rename limitations can reject retention safely;
the browser never silently falls back to permanent deletion. Existing sibling backups
from earlier versions remain recoverable through their original journal paths.
File overwrite retains the previous destination. Directory merges record each rename
and preserve emptied source directories. Undo and redo reverse acknowledged steps
without replacing existing paths and retain partial progress after conflicts. Retained
files consume disk space until restored or explicitly cleared from history. Clearing a
settled record permanently deletes only its validated retained entries, never an ordinary
move destination. Cleanup intent persists before deletion and remains retryable.
There is no automatic retained-data expiration or fixed record-count eviction. A directory
merge is limited to 10,000 planned steps before mutation to bound preparation memory.

Shift+Delete, or Shift+Cmd+Backspace on macOS, adds Shift to ordinary deletion for
permanent deletion. The context menu also offers this operation. The confirmation
states that it cannot be undone; this route creates no retained copy or history entry.

Each step persists intent before dispatch and its acknowledgement afterwards.
Missing replies or interrupted receipt writes retain an uncertain record and never
automatically replay the operation. New moves/deletions on that source stop until
manual recovery. The dialog shows the rename plan, including inverse intent for
an uncertain undo. After checking the paths, the user can explicitly confirm
forgetting the latest entry. Forgetting an uncertain operation remains blocked. Clearing settled history
requires explicit confirmation before permanently releasing its retained files. External edits, deletion or movement can prevent restoration.
Local undo compares the persisted filesystem object identity before moving a retained
entry. SFTP v3 exposes no durable object ID, so remote checks compare available type,
size and modification metadata. These checks cannot exclude a concurrent external
path replacement. Restoration never overwrites another destination entry.
History reads show the latest 50 entries plus the undo/redo cursor entries when older, without evicting records. The dialog
includes only the active step of an uncertain operation to bound response size.
Closing a view does not cancel admitted work. Journal IO uses bounded blocking
workers and receipts survive origin retirement. Dedicated reader channels close on
both success and failure.

This stack covers same-source browser operations. Cross-source transfers retain
their existing recovery protocol. Frozen plugin deletion APIs retain their
permanent-delete semantics. The private file-page broker exposes history reads to
bound sources and undo/forget only to the current owned mutation lease.
