# Plugin dependencies and activation

[简体中文](../../../../zh-cn/development/plugins/runtime/activation.md)

Required runtime dependencies are experimental. They are installed plugins that
must be ready before the declaring plugin starts. They do not import JavaScript
modules, grant access to another plugin's storage, or share permissions.

```json
{
  "apiVersion": 2,
  "dependencies": [{ "id": "shared-tools", "version": "^1.0" }]
}
```

This is a manifest fragment. Keep the usual identity, runtime, entry point and
permission declarations. Version ranges use Rust `semver::VersionReq`: for example
`^1.0` or `>=1.0, <2.0`. npm union and hyphen ranges are unsupported. Prereleases
need a matching explicit prerelease comparator; a stable range does not silently
admit a prerelease dependency. Theme packs cannot require runtime dependencies.

Manifest admission version 2 is necessary because old v1-only hosts would otherwise
ignore unknown dependency fields. They reject v2 packages. Existing v1 packages
remain supported; the JSON-RPC API and its stable contracts remain version 1.
`initialize.apiVersion` reports the package's manifest version, while
`initialize.hostApiVersion` is 1. This change does not declare all APIs stable or
make the application ready for 1.0.

## Enablement

An installed plugin can be disabled without uninstalling it. Disabling stops its
active runtime and removes transient contributions; activation planning, commands,
views and other contribution discovery remain blocked while it is disabled. The
choice is stored in plugin configuration. The desktop restores non-editor runtime plugins selected for launch after loading
security state and installed metadata. Enabling a plugin records its enabled state, while
activation starts on a view, command, matching authorized syntax request, or explicit start. Editor-only Node
plugins without syntax contributions stop after 30 seconds without requests. Syntax
providers stay resident after activation so reading or backgrounding a window does
not discard highlighting. Focus/visibility recovery can request unchanged syntax
again, with current permissions and runtime generation checks. Theme packs remain outside runtime activation. A disabled required
dependency makes the activation plan fail with `plugin.disabled`.

Unexpected stopped or failed states trigger recovery through the same permission,
admission and runtime setup as explicit starts. Each recovery makes at most three
attempts. Exhaustion leaves one persistent error notification with an action opening
the affected plugin details. Further status events cannot restart an exhausted recovery.
Declining permission or runtime setup ends that recovery. Explicit start or a capability request restores recovery eligibility. Enablement alone
does not start the plugin. Manual stop suppresses recovery for the current desktop
session. Disposing bootstrap cancels outstanding recovery and its late responses.

<a id="rule-plugin-enablement"></a>

> !rule-id `plugin-enablement`
>
> Persist plugin enablement, block disabled activation and contributions, start enabled plugins automatically, bound recovery to three attempts, and preserve manual stops.
>
> - !check [rust-tests](../../../../../src-tauri/src/plugins/runtime/activation/execution/planning/tests.rs)
>   - !case `disabled_root_or_dependency_cannot_be_planned`
> - !check [rust-tests](../../../../../src-tauri/src/plugins/config/tests.rs)
>   - !case `save_load_preserves_runtime_consent_and_custom_sources`
>   - !case `rejects_invalid_or_duplicate_disabled_plugin_ids`
> - !check [web-tests](../../../../../tests/features/plugins/components/PluginListWindow.test.tsx)
>   - !case `filters installed plugins by enablement and relays an enable action`
> - !check [web-tests](../../../../../tests/store/plugins/plugins.activation.test.ts)
>   - !case `starts enabled plugins while excluding disabled, theme and already running packages`
>   - !case `bounds rejected activation to three attempts with one final error`
>   - !case `bounds failed activation states to three attempts with one final error`
>   - !case `honors manual stop until a manual restart`
>   - !case `re-enables a plugin without starting it until a capability is used`
>   - !case `cancels recovery when stopped during permission approval`
>   - !case `retires old recovery before a new bootstrap generation`
> - !check [web-tests](../../../../../tests/store/plugins/plugins.test.ts)
>   - !case `reports an unknown plugin startup validation error and opens its plugin details`
> - !check [web-tests](../../../../../tests/app/bootstrap.test.ts)
>   - !case `waits for security initialization before automatically starting plugins without blocking presentation`
>   - !case `reconciles pushed plugin states after applying their snapshots`
>   - !case `resets plugin recovery when disposing and starting a new bootstrap`
>
> !manual-reason Synthetic component tests and activation planning do not prove that a running native runtime and its transient contributions stop before the disabled state is persisted.
>
> !manual-acceptance Disable a running plugin in a native build and verify that its runtime stops, its transient contributions disappear, and its disabled choice survives restart. Enable it and verify it remains stopped until a capability is used. Invoke a capability and verify activation, stop it manually and verify that it remains stopped for the current session, then restart the app and verify only plugins selected for launch activate automatically. Cause an unexpected runtime exit and verify bounded recovery and a bottom-right persistent error with a working plugin-details action after three failed attempts.

## Review and execution

The host plans from installed metadata without starting engines, detecting Node,
opening consent dialogs or downloading packages. Missing dependencies, incompatible
versions and cycles stop the request with specific diagnostics. Plugin details
show required package IDs and version ranges. Installation is always explicit.

Starting a plugin reviews each package and obtains its own permission approval.
Admission then binds the complete reviewed package fingerprints and original grant
generations. A package update, revocation or reapproval during a wait invalidates
the captured request; it cannot borrow a later grant. Internal preview and start
permits are process-bound WebView implementation details, not plugin SDK commands.

Every package's approved bytes, host/UI SDK compatibility and runtime are checked
before any engine starts. WASM is prepared at this stage. Node is resolved once per
plan and checked against every package's range. The host never implicitly selects
the user's installed Node: runtime selection and any system-runtime consent remain
explicit. Failed preflight preserves existing approvals and starts no plugins.

Dependencies start first. Native initialization and trusted frontend activation
must both finish before dependents become ready. Requests for the same runtime
share startup with independent waiters. Cancelling one root stops waiting for its
dependency; other waiters remain. The last unfinished waiter triggers settlement.
Already ready dependencies remain running if a root later fails or is cancelled.
Stopping or revoking a dependency retires its active dependents through the
existing runtime ownership and cleanup services. A cancellation request does not
prove that a remote resource has already stopped.

<a id="rule-plugin-permission-prompts"></a>

> !rule-id `plugin-permission-prompts`
>
> Isolate permission prompts by caller and artifact, reject stale approval, and keep permission reviews gated on pending work.
>
> - !check [web-tests](../../../../../tests/store/plugins/pluginSecurity.test.ts)
>   - !case `cancels one caller without dismissing another caller's permission prompt`
>   - !case `closes the prompt when its last caller cancels and rejects stale approvals`
>   - !case `does not share a permission prompt across replaced contents or changed declarations`
> - !check [web-tests](../../../../../tests/features/plugins/components/PluginSecurity.test.tsx)
>   - !case `does not show a permission modal without an explicit pending execution request`
>   - !case `explains each requested capability and Node process access before allowing execution`

## Bounds and discovery

`extensions.describe().runtime.activation` describes support. Treat its absence
as unsupported. The directory currently reports at most 16 dependencies per
package, 64 packages, 256 edges, depth 32, and 160 UTF-8 bytes per range. Plans read
at most 4,096 installed catalogue entries. There are at most 16 concurrent graph
requests; complete preflight has a 60-second deadline. Blocking file reads and
WASM preparation retain one of 16 worker slots until actual completion, including
after the waiting request is cancelled. Shared engine startup has its own bounded
coordinator and readiness deadlines.

The host keeps declaration contracts, graph resolution, admission, preflight,
execution and coordination in separate modules under
`src-tauri/src/plugins/runtime/activation/`. SDK dependency declarations and
discovery types live under `sdk/rpc/runtime/activation/` in the plugin repository.
Marketplace publication validates declaration shape and bounds; the host's Rust
SemVer parser is the final authority for range grammar and matching. SDK sync
checks discovery limits against the host implementation.
