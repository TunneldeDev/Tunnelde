# Runtime resource lifecycle

`resources.snapshot`, `resources.identify` and `resources.release` are **experimental**. They provide a bounded view of resources owned by the calling plugin's approved, current runtime. They do not introduce a second registration table or grant access to another plugin. Existing domain registries remain authoritative.

| Method               | Request                                | Result                                 |
| -------------------- | -------------------------------------- | -------------------------------------- |
| `resources.snapshot` | `{offset?: number, revision?: string}` | `{revision, items, total, nextOffset}` |
| `resources.identify` | `{kind, id}`                           | `{handle, kind, state}`                |
| `resources.release`  | `{handle: string}`                     | `{handle, outcome}`                    |

Each item contains only `handle`, `kind` and `state`. Kinds are `connection`, `forward`, `mount`, `task` and `transfer`; states are `owned`, `releaseRequested` and `cleanupRequired`. Paths, commands, credentials and global internal stores are not returned. Handles bind the plugin identifier, package fingerprint, runtime generation, kind and exact domain instance. They identify resources; they are never authorization credentials.

Only committed, active domain resources appear. Connections additionally require accepted ownership. Pending connection results, manually created or explicitly handed-off connections, other runtimes and completed task/transfer history are excluded. A paused transfer stays owned; requesting cancellation supersedes pause. Reusing a transfer ID creates a different instance and invalidates the old handle.

Pages contain at most 128 items and 64 KiB. The observation limit is 4,096 resources. Continue with `nextOffset` and the exact returned revision. On `plugin.resources.changed`, discard the accumulated pages and restart at offset zero. The revision covers handles and lifecycle states, not task output or transfer progress. This is a bounded observation across registries, not an atomic global transaction, retained snapshot or event subscription.

Releasing rechecks the current approval and exact domain ownership at the final action. Old handles cannot close a replacement listener or transfer, a handed-off connection or another runtime's resource. Resources with a tool-client lifetime also recheck that client. `released` means the owned connection transport and terminal worker, forwarding listener cleanup, or normal mount/process cleanup has completed. Dependent resources retain their own lifecycle and may still be cleaning up. `cancellationRequested` means a process task or transfer received cooperative cancellation; it remains active and consumes its existing domain quota until its worker settles. No forced unmount, history deletion, recovery-file deletion or rollback of remote commands is implied.

Observations have a 5-second deadline. At most 4 observations/disposals per plugin and 16 globally can be in flight. Once disposal is submitted, losing the caller does not cancel cleanup or release its operation capacity early. Errors retain their domain category; lifecycle validation adds `invalidRequest`, `changed`, `unavailable`, `observationLimit`, `busy`, `workerFailed` and `cleanupIncomplete` under `plugin.resources`. Unsupported methods must be detected with `api.describe` on older hosts.

The SDK's `sdk/runtime/resources/client.mjs` facade has strict signatures without the legacy dynamic overload. It uses the existing approved transport and does not start Node. Trusted UI plugins can call the same methods through `context.api.call`; their local `UiResourceScope` is separate. Durable runners, recovery records, UI scopes and general dependency activation are not covered by this catalogue.

Implementation is organized by domain and responsibility: `plugins/runtime/ownership/` owns reservations; `runtime/lifecycle/contracts/` owns wire DTOs; `adapters/` bridges each domain; `projection.rs`, `admission.rs` and `rpc.rs` handle paging, operation budgets and transport coordination. Domain lifecycle helpers stay beside their authoritative registries. Public TypeScript contracts live under `contracts/runtime/lifecycle/`; SDK DTOs, method maps, facade contracts and implementation are separated and checked during SDK synchronization. The existing protocol version and stable APIs are unchanged.

Native-view calls retain their exact issuing document and lease through the
resource RPC's bounded worker. `identify` and `snapshot` remain staging-safe for
restore; `release` is committed-only and rechecks the original origin before the
actual disposal. A delayed result or cleanup cannot be accepted by a replacement
view. The native policy table is the single source of this classification, so a
staged view cannot silently turn a read into a committed effect.
Scoped tool calls and ordinary non-native transports retain their existing
client/request and grant checks.

The same boundary rule applies to the closed read catalogue: every method marked
staging-safe rechecks its original origin before and after the actual in-memory,
database, filesystem or long-poll read. A coordinator reply cannot convert a staged
read into a committed effect or deliver a delayed snapshot to a replacement view.
Owned transfer status/cancellation remains ownership-scoped and does not require an
unrelated SFTP permission. The policy table and the actual checks are covered by
Rust tests; adding a method requires both.

## Identify a resource explicitly

`resources.identify({kind, id})` returns the same `{handle, kind, state}` item for one
current, committed resource owned by this runtime. `id` is the existing domain ID:
`sessionId` for `connection`, forwarding rule ID for `forward`, `mountId` for `mount`,
`taskId` for `task`, and transfer ID for `transfer`. Do not infer ownership by comparing
snapshots before and after concurrent creation. The selector rejects extra properties;
`id` must be nonempty, at most 512 UTF-8 bytes, without control characters.

Missing, foreign, retired, pending-result and handed-off resources all return
`plugin.resources.unavailable`. Identification grants no permission and registers
nothing. It queries only the selected domain using the existing observation budget;
an unrelated mount operation does not block a connection query. The result identifies
the instance current at observation, not necessarily the result of an earlier create.
Retain that exact handle: a subsequent replacement or handoff prevents its release
from touching the new owner or instance. Snapshot shapes remain unchanged.

Discover the method with `api.describe`; newer extension catalogues also expose optional
`runtime.resources.identify`. Older hosts may omit it. The strict SDK facade provides
`createRuntimeResourcesClient(host).identify({kind, id})`.

<a id="rule-view-resource-disposal"></a>

> !rule-id `view-resource-disposal`
>
> Acquire only after commit, retire scopes and dispose late subscriptions while asynchronous work stays counted.
>
> - !check [web-tests](../../../../../tests/lib/extensions/runtime/views/mount.test.ts)
>   - !case `does not acquire during construction and creates a fresh lifetime after committed-effect replay`
>   - !case `closes forgotten work immediately while charging late asynchronous cleanup to the module`
>   - !case `notifies the mounted owner on module retirement and detaches its subscriptions`
>
> - !check [web-tests](../../../../../tests/lib/events/eventLifecycle.test.ts)
>   - !case `disposes a late registration without recovering an abandoned view`
>   - !case `releases all subscriptions even when a disposer or error reporter throws`

<a id="rule-async-task-ownership"></a>

> !rule-id `async-task-ownership`
>
> Keep cancelled or revoked work out of admission and retain terminal diagnostic details.
>
> - !check [rust-tests](../../../../../src-tauri/src/plugins/tasks/tests.rs)
>   - !case `output_keeps_failure_detail_after_the_last_event_is_drained`
>   - !case `blocked_stdin_and_full_queue_do_not_block_cancellation`
>   - !case `revoked_before_start_never_polls_operation`

## Compose with a view lifetime

Register cleanup only for an explicitly selected resource that this view should own.
For example, given a saved `sessionId` belonging exclusively to this view:

```jsx
function ConnectionView({ resources, sessionId }) {
  const { useEffect } = context.sdk.react;
  useEffect(() => {
    const lifetime = resources?.child?.();
    if (!lifetime) return;
    void lifetime
      .acquire(
        () => context.api.call("resources.identify", { kind: "connection", id: sessionId }),
        async (resource) => {
          await context.api.call("resources.release", { handle: resource.handle });
        },
      )
      .catch((error) => {
        if (!lifetime.signal.aborted) console.error(error);
      });
    return () => lifetime.dispose();
  }, [resources, sessionId]);
  return null;
}
```

The child handles effect replay and changed dependencies. Hidden retained views stay
live; closing the view starts its registered cleanup, including cleanup of a late
identification result. Releasing a native resource still rechecks its exact ownership;
cleanup errors remain diagnostic and must not be presented as successful disposal.
Do not register unrelated resources or durable runners for view cleanup. Closing a
view never implicitly stops a runner or deletes its recovery record. Module retirement
may already deny `context.api` calls; the existing host-owned runtime retirement then
remains responsible for native resource cleanup. The UI scope is neither a permission
bypass nor a transport that survives module retirement.
