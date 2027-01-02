# Monitoring providers

[简体中文](../../../../zh-cn/development/plugins/services/monitor-ui.md) · [Interface providers](../workspace/ui-providers.md)

The experimental trusted UI SDK exposes `provider: "monitor"` for both the full
monitoring page and compact remote inspector. Declare a component view without
`location`, request `ui.trusted`, `sessions.read` and `monitor.read`, then register
the view normally. Users explicitly select it in Settings → Plugins → Interface
providers. Installation alone never selects a provider.

`props.monitor.snapshot.presentation` distinguishes `page` from `panel`. The
immutable snapshot identifies the connection, host, title and revision; includes
sampling ownership, request state, errors and the latest absolute resource values;
and reports at most 240 timestamped history points. Unknown or invalid metrics are
`null`. `latest.load` is an immutable three-element tuple. Process inspection and
control retain their separate native lifecycle and APIs.

Read history with `monitor.read({ revision, offset? })`. Each page contains at most
128 points, oldest first, with `nextOffset` for continuation. Retained pages are
independent immutable copies. A mismatched revision or invalid offset is rejected.
The current visible frame may call `monitor.refresh()` to request a sample through
the existing shared sampler. Concurrent requests coalesce; completion or failure
appears in a new snapshot. Hidden, closed, disconnected or revoked views cannot
start new work through a retained handle.

`monitor.Charts` optionally mounts the existing native charts/cards, at most once
per provider instance. Omitting it allows custom rendering from the bounded data.
Sampling belongs to the host, so omission does not pause a visible monitor. The
page and panel share one completion-based native recorder per connection. Background
recording follows the user's monitoring preferences. Hiding a provider releases its
live view and refresh access even when the native recorder continues. Stopping the
recorder invalidates in-flight results. A new visible provider receives up to 240
recent raw samples independently of the built-in chart range and downsampling.

The host keeps titles, connection errors, process controls and recovery access.
Provider failure or duplicate chart mounts recover the native interface. Restoring
the built-in interface preserves the existing chart DOM and history. Permissions,
runtime generation and provider selection are checked on each read or refresh.
Trusted frontend code still shares the host execution context; restricted mode
remains the recovery route for code that blocks the UI.

The source contracts live in `src/lib/extensions/contracts/monitor/`: `sample.ts`
and `reading.ts` describe data, while `provider.ts` describes presentation access.
Private projection and authorization live in `extensions/monitor/`; actual native
components and shared sampling live in `features/monitor/components/` and
`features/monitor/runtime/`. The SDK generator mirrors only public contracts,
checks dependency cycles and rejects private type imports. The compatibility entry
point only re-exports domain types. This provider is experimental and does not
change the stable RPC contract or imply that every domain is ready for 1.0.

## Sampling transport lifetime

Sampling commands share at most 64 owned SSH channels across the application.
Waiting for a slot, opening the channel and collecting output use the same
eight-second deadline. Cancelled or timed-out unconfirmed opens retain their slot
until a reply or session disposal; late channels close without running a sample.
Cleanup closes only the sampling channel and preserves the parent SSH connection.
Closing a channel does not prove that an already dispatched remote command exited.

<a id="rule-monitor-provider"></a>

> !rule-id `monitor-provider`
>
> Retain sampling across render changes, reject old context actions, pause inactive surfaces and reauthorize reads.
>
> - !check [web-tests](../../../../../tests/features/monitor/MonitorProvider.test.tsx)
>   - !case `retains the same native chart nodes and sampler through provider restoration`
>   - !case `samples without Charts, rejects retained refreshes after new data and pauses inactive pages`
>   - !case `reauthorizes token, selection and read permissions without requiring write permissions`
>
> - !check [web-tests](../../../../../tests/features/monitor/components/MonitorDashboard.test.tsx)
>   - !case `commits resize only on release and rolls a preview back on Escape`
>   - !case `shows persistence failures and rejects foreign drag data without changing layout`

## Detailed performance metrics

Experimental RPC `monitor.stats` adds optional `details`, sharing the existing SSH sample channel, eight-second total deadline and counter lifecycle. The UI SDK latest/history projections retain their contract; custom plugins can read details through RPC. Sources are `/proc`, `/sys`, optional `ip`, and optional `nvidia-smi` limited to one second. Sampling is read-only and unprivileged. Missing values, initial rates and reset counters stay unavailable. Samples are bounded to 4096 logical CPUs, 32 leaf disks, 64 adapters and 16 GPUs. Process/thread counts precede the top-five truncation.

CPU details include average reported frequency, base/maximum frequency, model, sockets, physical/logical cores, reported cache, processes, threads, allocated Linux file handles and limit, uptime and per-logical-processor usage. File handles do not represent Windows kernel handles. Memory includes available, cached, buffered, slab, committed/limit, page tables, kernel stack and swap. Disk activity uses busy-millisecond deltas; response time divides read/write duration deltas by completed operations, remaining unavailable without operations. Adapters expose independent rates, link capacity, MAC, state and IPv4/IPv6. Available NVIDIA drivers expose utilization, VRAM, temperature and driver version. Windows-only fields are not fabricated.
