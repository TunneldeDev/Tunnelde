# Core contract closure for 1.0

The desktop application owns its domain services. Tauri commands, local
automation and plugin RPCs are adapters to those services; their protocols and
permissions are distinct. A working internal command is not automatically a
public API. The application version does not silently promote an experimental
method to stable.

## Credential ownership

Host, proxy and plugin secrets use the application-owned vault injected through
`AppState`. The keyring service is the configured application identifier.
Production keeps `dev.tunnelde.app`. Existing host/proxy secrets remain readable
through an explicit legacy binding until changed or forgotten. New saves use
immutable random OS item names and publish a database binding after confirmation.
Isolated
applications use their own service and never fall back to production credentials.
Changing the data directory alone does not isolate OS credentials; QA builds must
also use a distinct application identifier. Instances with the same identifier
intentionally share that credential service. This naming boundary is not an OS
access-control boundary against other programs running as the same user.

Native-save recovery tokens keep their separate, application-derived service.
Public transports cannot select a vault service or change the application's
identifier. No credential values enter API discovery, logs or snapshots.

Private desktop `host_editor_save`, `proxy_profile_save`, `credential_status` and
reviewed connection credential operations share bounded blocking workers for OS
credential access and retirement. Their shared budget admits at most 16 operations, including queued work;
overload returns `credentials.busy`. Cancelling the command future before worker
admission prevents a queued operation from starting. After admission, the worker retains
capacity until OS access settles; losing the reply does not roll back a write.
Original host/profile, route and trust authority, binding revision and underlying
OS errors remain part of the operation. Host fields and route commit atomically;
proxy fields commit with their binding authority. Editors receive committed
fields even if the following credential operation fails, and retain the editor
for retry against the same host/profile. Status still reads the bound credential
and can require OS authorization. These desktop commands do not add stable API methods.

Schema migration 6 stores no secret values. Short database transactions own item
intents, CAS publication, configuration incarnations and exact-item retirement.
No database/settings/route authority guard spans OS access. A stale write cannot
publish its item or delete a replacement item's secret. Forget publishes a
tombstone before deferred deletion; it never falls back to a legacy key. Host or
profile destination changes discard implicit credentials, while cosmetic edits
preserve them. Relevant route, proxy selection and trust A→B→A changes revoke old
authority; unrelated selectors and display edits do not. Password publication
changes the binding revision without invalidating its own SSH prompt review.

After exclusive storage ownership, startup recovers bounded metadata pages before
workers start. Failed OS writes retain their original unknown intent; cleanup
addresses only the retired item, does not replay a save, and retains failed claims
for restart recovery. All native readers use these bindings; plugin secrets keep
their existing namespace and authorization. This is not an atomic transaction
with external OS edits, and copying a database does not create an independent
credential namespace when both copies use the same OS service. Future-schema
databases must be refused by older builds rather than silently downgraded.

Windows CI explicitly runs the binding lifecycle against its real OS credential
store using a random QA service. The default-ignored fixture checks schema-5
migration, replacement, cross-process reads, durable forget, unpublished-item
recovery and exact cleanup without deleting a neighboring service. macOS CI
cross-compiles the app and test harness on Linux. Native signing and Keychain
continuity checks run during release packaging. The fixture child
has a 60-second deadline and its CI step a three-minute deadline. This hosted
test does not prove installed-app Keychain authorization, physical user prompts,
or the cause of a reported desktop freeze.

The reviewed SSH saved-password fallback shares this worker budget. Its original
route snapshot and credential-host scope are checked at actual worker admission,
after the read and again before authentication uses the result. No database guard
spans OS access. A changed review discards the read result instead of refreshing
the user's review or authenticating against edited configuration. This read-only
boundary shares the immutable binding repository with reviewed writes/deletes;
their original configuration checks run before OS mutation and publication.

Preparing the desktop SSH review also uses this bounded worker capacity because
capturing the transport can read an authenticated proxy's saved password. The
displayed host is checked against current storage when the worker actually runs,
before proxy credential access; queueing does not refresh a stale dialog. Shared
route capture checks saved connection inputs and dynamic source scope before
transport inspection, then keeps its complete post-read verification. Database
locks are released before OS access. A concurrent edit can still require discarding
a completed read. Other review operations retain their existing authority and
scheduling rules.

HTTP proxy credential reads and client construction for updates, release history,
the marketplace and helper downloads share the bounded credential workers. A check
captures its network settings once; discovery, backoff identity, manifests and the
retained package updater use the same resolved proxy. Existing source/channel
generation checks still govern publication. Cancelling a marketplace download
while preparation waits prevents its later GET; an already admitted OS read can
continue holding capacity until it settles. The history deadline includes route
preparation and preserves selected notes when history is unavailable. No TLS,
signature or explicit-proxy fallback policy is relaxed. System clients can be
reused for up to 30 seconds; their backoff identity stays with that client.
External OS proxy/secret changes are not observed as an atomic OS transaction. Other
credential consumers retain their separately documented boundaries.

Native proxy diagnostics resolve the selected TCP route on the same bounded
workers before connecting. The 15-second TCP budget includes route preparation;
a timed-out or abandoned preparation cannot dial when its OS read finishes late.
The three quality samples reuse one resolved route. The optional HTTPS test has
its own 15-second budget including worker-based client construction, and keeps
TLS verification and the selected proxy. Saving a connection route validates
proxy selection and URL fields without reading a saved password. This does not
change the separate authority rules for reviewed credential mutations.

The recovery browser's probe, trust, connect and final open perform slow OS
proxy inspection before retaining registry, connection or recovery metadata
guards. Their native observation is opaque and cannot be supplied over IPC.
Final effects match the same pending object and original recovery token, then
check persisted hosts, routes, known keys and effective SSH proxy configuration.
The durable settings row is authoritative even before its in-memory publication;
malformed stored settings reject admission rather than silently using defaults.
Unrelated profiles and display names do not revoke an operation. Trust advances
only the approved endpoint and aliases without another OS read inside the guard.

Open reserves an existing connection while preparing asynchronously. A competing
busy request cannot cancel its owner. Cancellation, failed or dropped acceptance
retires only the matching pending object and closes its newly acquired private
connection; reused user-owned sessions retain their separate ownership. No OS
transaction is promised for external proxy or credential changes: the observed
transport precedes the final pure configuration check. Reviewed credential
writes/deletes retain their separate mutation authority and immutable-item CAS;
the browser observation alone is not authorization for a credential write.

Plugin engine and local process-task proxy environments are prepared on the same
bounded credential worker, outside the runtime thread. Initial and final database
admission yield on mutex contention and share the preparation deadline instead of
blocking behind a credential writer. Effective plugin/process proxy selection is captured from persisted settings before queueing and checked
again before applying the native environment. Direct and system inheritance retain
their existing meanings. A local task's deadline includes preparation; cancellation,
revocation or expiry during preparation prevents late launch admission. After
preparation, the original runtime grant and cancellation are checked immediately
before spawning, without an intervening await. This is prelaunch admission, not
an OS transaction with external credential changes or concurrent revocation after
admission; launched children retain their existing owned cleanup rules.

### Workspace protection and credential storage

Existing databases start in original mode with per-item system credentials. A
new database starts in unified mode. Unified mode encrypts each credential
with a database-specific data key and authenticates its credential identity
as associated data. With protection off, the native credential store holds
the data key and Rust caches it after the first read. Mode changes journal a
verified copy before switching readers and retire the source afterward.
Application-managed private keys use encrypted records with opaque local
references. External key files remain under the owner's control.

App protection is off by default. When enabled, it wraps the data key with
the app password and a separate recovery key. The optional system alternative
uses a system-store copy of the data key and native verification in the app.
TOTP and backup codes protect the app's unlock flow. The wrapping password and
recovery key are the cryptographic protection for a copied vault. Lock
revokes old workspace authority and discards the cached data key. Existing
connections, transfers and forwards can continue while the workspace is
locked.

<a id="rule-workspace-vault"></a>

> !rule-id `workspace-vault`
>
> Reuse one device key in unified mode, preserve the source until migration
> verifies the target, and reject old credential authority and used factors
> after locking or restarting the workspace.
>
> - !check [rust-tests](../../../../src-tauri/src/vault/secure/tests.rs)
>   - !case `unified_uses_one_device_key_read_for_all_credentials`
>   - !case `migration_resumes_and_keeps_source_until_destination_is_verified`
>   - !case `locked_workspace_rejects_old_leases_and_reused_backup_codes`
>   - !case `totp_matches_rfc6238_and_rejects_replay`
>   - !case `policy_rejects_out_of_range_custom_values`
>   - !case `managed_key_reference_reads_encrypted_content_and_cleans_failed_publication`
>   - !case `migration_protects_existing_managed_key_and_keeps_it_readable`
> - !check [rust-tests](../../../../src-tauri/src/platform/ipc_authority/tests.rs)
>   - !case `locked_workspace_admits_unlock_and_rejects_product_commands`
>
> !manual-reason An in-memory credential store cannot show prompts after replacing a signed macOS bundle or display an interactive Windows Hello dialog.
>
> !manual-acceptance Migrate two existing macOS host credentials, replace the app bundle with the next build, then connect to both in one run and observe at most one keychain read prompt with protection off. On Windows, verify both optional system unlock policies, cancel Hello to check that the workspace remains locked, and verify that a successful unlock still requires a code with TOTP enabled.

<a id="rule-credential-owner-cas"></a>

> !rule-id `credential-owner-cas`
>
> Separate proxy and host owners and commit secrets with original authority and compare-and-swap; stale or malformed data cannot revive previous authority.
>
> - !check [rust-tests](../../../../src-tauri/src/services/credentials/bindings/tests.rs)
>   - !case `host_and_proxy_owners_are_distinct_and_records_never_accept_secret_payloads`
>   - !case `competing_saves_have_one_cas_winner_and_loser_retires_only_its_own_item`
>   - !case `slow_platform_write_does_not_hold_database_and_cannot_publish_after_owner_invalidation`
>   - !case `malformed_metadata_fails_closed_instead_of_reviving_legacy_credential`
>   - !case `stale_forget_cannot_erase_a_competing_published_password`

## Compatibility rules

- A stable interface has an owned request/result/error schema, documented effects
  and lifetime, a compatibility fixture and a real producer/consumer test.
- Within the same major contract version, required input fields cannot be added,
  accepted inputs cannot be narrowed, existing outputs cannot be removed or
  reinterpreted, and error codes cannot change meaning. Additive output fields
  require consumers to tolerate them before being introduced.
- A revision is opaque and identifies a persisted generation. Writers use the
  original revision; stale edits fail rather than overwriting newer settings.
  A retry is not a new authorization and cancellation is not rollback.
- Events are invalidations unless their contract explicitly promises delivery.
  Consumers must be able to reconstruct state from a snapshot. Reconnection and
  window recreation do not imply that an old plugin/runtime owner is authorized.
- Errors expose a stable code and safe public details. Diagnostic messages can
  evolve. Logs must identify the domain/stage without exposing credentials.
- Deprecation is discoverable and documented. A replacement and migration period
  precede removal in a new major contract. Existing stable plugin-v1 guarantees
  remain in force; CLI-v1 does not replace them.

## Domain ownership and release gates

The stable local protocol v1 surface is limited to these seven methods.
The versioned declaration and immutable historical baselines are documented in
the [compatibility policy](../automation/local-api-compatibility.md):

| Surface                                                            | Contract boundary                                                                                                                                                                                  |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api.describe`, `app.info`                                         | Protocol/method discovery and running build identity; offline CLI discovery describes its own build, not the host                                                                                  |
| `hosts.list`                                                       | One saved-host snapshot through the shared host service; no credentials, mutation or plugin-provided hosts; array order is unspecified                                                             |
| `sessions.list`                                                    | One live connection snapshot; IDs identify connections rather than durable hosts; a returned connection may disconnect immediately; `connectedAt` is Unix milliseconds; array order is unspecified |
| `preferences.schema`, `preferences.snapshot`, `preferences.update` | Public settings only; opaque revision, strict partial field updates, whole collection replacement and stale-write rejection; no migration or credential access                                     |

Snapshots do not reserve resources or promise event delivery. The local protocol
is request/response; it exposes no event stream. Preference commits still publish
the application's normal invalidation event internally. Lost replies to writes
are ambiguous: re-read the snapshot and inspect the result rather than replaying
with a fresh revision automatically. Local callers already run as the same OS
account; the capability grants this limited surface without plugin permissions
or an interactive approval prompt.

The existing 16 stable plugin methods retain their separate frozen contract.
Additional local mutations, plugin UI extensions, runners and advanced transfer
recovery can remain experimental after desktop 1.0. They are not required to
reach the first stable local contract. Release gates continue to include historical
client compatibility, supported-platform binary checks, basic file safety, and
actual installation/upgrade data preservation. A new API method is not a gate.

This table is a closure checklist, not a claim that every domain is stable.
The [local API](../automation/local-api.md) is the first external-program adapter.

| Domain               | Existing owner                                                          | Closure required before promising its public stability                                                                             |
| -------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Discovery and errors | `automation/contract.rs`, plugin catalogue and historical core fixtures | Version negotiation, authentication, bounded framing, exact result/error exclusivity and historical consumer                       |
| Hosts                | `services/hosts.rs`                                                     | Independent public DTOs; validation, audit, rename and invalidation preserved across adapters                                      |
| Connections          | `ssh/session.rs`                                                        | Explicit connection/host identity, trust/auth flow, disconnect and cancellation semantics; no credential-bearing result            |
| Preferences          | `services/settings/preferences/`                                        | Frozen public schema, revision conflicts, validation/effects ordering and restart requirements; internal Settings excluded         |
| Profiles and storage | `settings_profiles/`, `storage/`                                        | Export/import limits, migration/recovery and data preservation; incomplete recovery stays experimental                             |
| Forwarding           | `services/forwarding/`                                                  | Persisted rule revision distinct from runtime connection identity, accurate disconnected state and shared validation               |
| Files and tasks      | `services/files/`, `ssh/files/`                                         | Basic copy/move/cancel/reconnect, safe source retention and cleanup; unknown side effects cannot be inferred from missing paths    |
| Diagnostics          | `logs/`, `platform/logging/`                                            | Bounded pages, domain attribution, cursor/filter and redaction rules; diagnostics do not become a reliable audit stream implicitly |
| UI and extensions    | `src/lib/extensions/`, domain bridges                                   | Existing stable promises remain; advanced contributions and remote runners may remain experimental for 1.0                         |

Do not expand RPC counts as a substitute for closing these boundaries. Do not
make every plugin or advanced transfer recovery mechanism a prerequisite for
the first stable desktop release. Basic file safety, actual installation and
upgrade preservation remain necessary even when advanced features are deferred.

Native local listing, directory creation, file creation and deletion use the
bounded `services/files/local.rs` worker adapter. The eight queued or running
operations retain capacity until actual filesystem work settles. Cancellation
before admission prevents a late mutation; cancellation after admission does
not roll it back. Existing filesystem behavior and errors remain shared with
the synchronous domain implementation. Plugin calls retain their immediate
authorization-to-operation boundary; they do not enter this native queue.

Native `hosts_snapshot` and plugin `hosts.snapshot` use the same bounded host
reader. At most four actual workers are admitted, including queued workers;
abandoning a reply does not release a running worker's capacity or storage owner.
Database contention is polled on that worker without retaining plugin policy.
Cancellation and the original plugin identity/permissions are checked while
waiting and after database release. Only lock-free cancellation runs inside the
single-lock groups/hosts snapshot. Active SQLite statements are not preempted.
The native/plugin fields and query errors are preserved; the stable local
`hosts.list` adapter retains its separate public projection and error contract.
This does not move host mutations or every database consumer to background work.

## Automated evidence

`scripts/ci/contracts/check-core-contract.mjs` checks the historical stable plugin floor.
`scripts/ci/contracts/check-local-api-contract.mjs` validates actual local-domain producer
outputs against the finite stable declaration, discovery schema and unchanged
historical fixtures. `src-tauri/tests/automation_cli.rs`
runs real console and desktop CLI subprocesses against a fixed v1 wire fixture.
These checks do not replace actual desktop service integration or packaged
cross-platform installation and upgrade tests.

The public-package CLI checks also compare the discovery emitted by each 1.0
candidate or later package with the frozen local v1 baseline, including method
metadata, input/result schemas, transport and errors. Earlier 0.x packages remain
valid upgrade sources without claiming that stable declaration. The package
report records whether the stable floor was verified; seven successful calls
alone do not establish it.

## Embedded RDP ownership

The main window owns private RDP sessions in `platform/rdp`. Session UUIDs and
native generations reject late input, frame reads and stale certificate decisions.
Each session owns a cancellable client worker, bounded output queue and framebuffer.
Snapshots carry safe status, endpoint identity and certificate observations. Frame reads reconstruct a
full image after missed delivery and return an empty payload when unchanged.
The frontend keeps ordered input, translates contained coordinates and releases
pressed keys/buttons when focus is lost. Hidden tabs suspend rendering and resizing.
RDP views transfer through the native panel lease protocol. The panel gateway binds
each request to its current document and lease while the original RDP commands remain
main-window-only. A transfer stages the same native session, privately moves an unsent
password draft, and freezes input until ownership commits. Hiding, moving and returning
preserve the session generation. Passwords never enter panel capsules or models.
Login preflight admits one attempt per view. Hiding or closing the view retires an
attempt before it starts a native connection. Pure pointer moves leave two input
queue slots available for lossless input by holding spare permits only while
reserving and sending each move. A move that cannot preserve this headroom is
discarded without retaining it for replay or changing the session or held
key/button state. Lossless input that cannot enter the queue still cancels the
session to prevent stuck keys or text sent with incomplete modifier transitions.
Accepted input keeps its queue order.
A closed receiver rejects input without cancelling the worker, which owns the
terminal or recovery decision. Ownership releases follow the same distinction.

Resolution requests also leave two release slots free. When the queue is busy,
the worker retains only the latest unsent size and retries admission every 50 ms.
While waiting for the new frame, further pointer motion requires progress on
the client's input queue so repeated moves cannot crowd out clicks.
After eight seconds without a matching desktop frame, session reads expose the
pending dimensions and request ID. The visible active owner can confirm recovery
through the existing input lease, generation and epoch checks. The worker checks
the ID and pending state and handles confirmation outside the busy input queue.
A matching frame retires the prompt. An idle desktop alone never triggers it.
An IronRDP display fallback or a confirmed stalled resize uses the same bounded
recovery path as transport loss. A fresh client requests the most recent size
with a minimum login size of 640 × 480. The replacement does not replay the old
queue or repeat a resize if the server negotiated a different size.

After the first desktop frame, a typed transient socket failure can start up to
three automatic reconnection attempts, delayed by 1, 3 and 6 seconds within a
45-second recovery window. Each attempt has at most 12 seconds to deliver its
first frame. The native worker retains the originally admitted Zeroizing login
request and constructs a fresh client, verifier observation, input queue and
clipboard backend for the same endpoint and identity. Standard reauthentication
lets the server choose whether to resume its desktop. Built-in ARC stays disabled.
Enabled channels can announce current clipboard/device state during fresh setup.
Dropping old queues does not promise continuity of clipboard file transfers or
remote drive operations. Those OS/server behaviors require separate acceptance.
Initial failures and graceful disconnects never start retries. Retry socket setup
failures and timeouts may consume the remaining budget. Authentication, denial,
certificate, negotiation and protocol failures stop recovery. Since the client
has no public connection subphase event, EOF/reset during negotiation or login is
also terminal. Informational logon notifications and warnings preserve the session.

The logical session generation and window lease survive recovery. An input epoch
advances before every retry, rejecting commands dispatched before the interruption.
Old clients and their queues are dropped before replacement. Held input, frames
and frontend render/input bookkeeping are reset, and only a fresh frame admits
input again. Recovery does not record another host use or save a profile. Cancel,
close, vault lock and generation retirement cancel backoff and setup. Changed
certificate trust during recovery requires a fresh explicit login and review.
Credentials never enter snapshots or persistence and are released with the worker.

Document visibility gates frame polling and resize requests independently of
panel visibility. Hide releases held input. Restore and canvas context recovery
request a complete frame. A retired surface cannot report a late failure, and
unavailable-frame rejections reconcile with native session state before notifying.
Sample recurring input, session and frame errors independently. Keep only the
operation and safe IPC metadata, excluding request bodies and endpoint identities.

A saved RDP profile hydrates only after the mounted view has an active, visible
native owner and its private password transport is ready. A completed load survives
deactivation and hiding, preserving unsent password/domain drafts and the Remember
choice without another vault read. An interrupted initial load retries on activation.
Late results cannot replace a newer draft. Saved destination or login identity changes
and vault lock/unlock invalidate that completion. Profile-populated login controls
wait for initial hydration, while endpoint edits can still detach the saved identity.
Capture keeps passwords in the private handoff transport. A completed profile's
nonsecret identity marker accompanies the complete login/display/options/Remember
capsule. After ownership commits, the destination inherits that completion only
for its initial saved identity and security epoch, preserving the exact draft
without another vault read. Fresh or unhydrated views still load their profile.
Every private password flush binds the exact saved host ID and login text (host,
port, username and domain) to a fresh opaque receipt. Only that receipt and identity
can read the draft through an authorized owned or staged target. An absent,
security-revoked, connection-cleared or replaced draft returns null, while an
intentionally empty draft returns an empty string. Capsules carry only the receipt.
This change is confined to the internal panel gateway and preserves native document,
lease, saved-target and freeze checks. Missing or mismatched receipts and failed
private reads reject staged handoff readiness so ownership can roll back.
An authorized already-owned remount with a missing or mismatched receipt instead
retains validated nonsecret fields, clears its password and permits manual input.
It suppresses initial saved-profile hydration, so the old checkpoint cannot revive
or replace the user's draft with a vault password. Authorization and transport errors
still block readiness. Identity or security changes retain normal invalidation.
Explicit Connect and settings reconnect can load a remembered password again
for the exact saved target and domain. Validate view ownership, active span,
draft and security generation before using a late result. A manually cleared
password stays empty. Check credentials before disconnecting an existing desktop. If the user also
requested new host defaults, complete that write before disconnecting.

Login capture accepts bounded partial text, including empty fields, rather than
requiring a connectable endpoint. Host, port, username and domain limits are 253, 5,
512 and 255 UTF-16 code units, within the existing 1 MiB capsule limit. Probe and
connect still validate the endpoint. Identity and password edits invalidate pending
captures and private reads. Async checkpoint and move captures retain their existing
exclusive reservation, including late writes, so a delayed checkpoint cannot overwrite
a successful move's private proof. A checkpoint flushed without publication becomes
a stale receipt and follows the owned-remount recovery above. Queued profile saves belong to their
original active span, saved identity and security epoch. Hiding and resuming never
revive an old write or its error. A write already admitted to native may still finish.

Normal TLS certificate/name validation precedes endpoint-scoped certificate
exceptions. A credential-free negotiation/TLS preflight can observe a failed handshake before login; the actual authenticated connection independently verifies its certificate. Only an observed failed handshake can create a review. Trust commits
compare the previous exception revision under a database transaction. Approval consumes at most one native private retry. Cancellation, successful authentication and noncertificate failures drop that retry. Saved RDP/VNC passwords use immutable vault bindings with destination and security-generation checks; nonsecret domain/display/fit options live in a separate host-owned table. Session display changes stay local to the tab by default. An explicit save compares the destination, domain and previously loaded options in the same transaction as the options update. Separate credential commands check the domain and never write options. Host previews read display metadata only. The host editor uses `inspect` to read preferences and immutable binding presence without retrieving a password. The private editor command checks the inspected destination and options before committing fields, route and options in one transaction. An RDP domain change detaches the previous password in that transaction. Vault writes follow the commit and can be retried on the saved host. Moved RDP views can access only the saved credential target admitted by main and must still hold the current active lease. Passwords remain
inside the login attempt and native client, and never enter snapshots, workspace
persistence or protocol diagnostics. Tab movement retains session ownership. Explicit
close, cancellation, vault lock, page reload and app exit cancel the worker, including
during connection setup. Restored workspaces require authentication again.

Regression evidence lives in `platform/rdp/tests.rs`, `platform/rdp/certificate.rs`,
`platform/rdp/input.rs`, `platform/rdp/worker/tests.rs` and `tests/features/rdp`. Live-server acceptance covers
Windows/xrdp sign-in, cursor, IME, resize and certificate replacement.
