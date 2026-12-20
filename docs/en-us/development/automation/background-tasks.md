# Background tasks

[简体中文](../../../zh-cn/development/automation/background-tasks.md)

The workbench task service separates execution, reporting and presentation. A feature can
publish work in the shared, movable task window without depending on file management.
The status-bar entry and the F1 **Background tasks** command open the task list.
It can stay in its resizable floating window, open from the activity bar, or move into
the workbench through its header action. Drag its sidebar title or tab to dock it at
any edge. Activity and status buttons hide and restore a docked panel in place; F1
reveals it without opening a second window. **Open as a floating window** returns
it to the saved floating size and position.
Tasks never open it automatically. Groups load twenty rows at a time; completed work
starts collapsed. A task may set `visible: false` to keep it out of this UI.

The task button highlights active work and shows progress, or an indeterminate indicator
when totals are unknown. The fixed toolbar clears all removable finished records across
collapsed groups and pages, including failures with a `clear` action. Running, paused,
hidden and recovery-only tasks are retained. Clearing uses at most four concurrent source
actions and waits for completion; one failed action does not stop the remaining records.

For a transfer stuck in **Needs attention**, **Retry cleanup** checks the original
destination. **Force remove task** asks for confirmation and moves that pending
cleanup into **Removed tasks** even while offline. This stops the status-bar
reminder and excludes the entry from plugin task snapshots and bulk clearing.
Expand the group to inspect recovery paths, retry cleanup or restore reminders.

The journal stores `cleanupDismissed` separately from the transfer outcome. Older
records default to visible. The operation requires an inactive transfer awaiting
cleanup and preserves the original source, completed files, backups and outstanding
receipts. Temporary files can remain at the destination. Reconnecting can retry
the original cleanup under its normal ownership and identity checks. Successful
cleanup retires the record.

## Wrap asynchronous work

```ts
import { runBackgroundTask, withBackgroundTask } from "@/lib/tasks/background";

const result = await runBackgroundTask({ title: "Build index" }, async ({ signal, report }) => {
  for (let index = 0; index < documents.length; index++) {
    signal.throwIfAborted();
    await indexDocument(documents[index], signal);
    report({ progress: { completed: index + 1, total: documents.length, unit: "items" } });
  }
  return documents.length;
});

const refresh = withBackgroundTask(
  (folder: string) => ({ title: `Refresh ${folder}`, visible: false, cancellable: false }),
  async ({ signal }, folder) => refreshFolder(folder, signal),
);
```

The wrapper preserves the return value and rejection. Reports may contain a message and
progress in bytes, items or percent. Omit the total for indeterminate progress. Cancellation
is cooperative: the Cancel action aborts the signal, but the task remains running until
the operation settles. Check the signal and release resources in `finally`. An operation
that succeeds after a late cancellation is recorded as completed; unrelated errors remain
failures. A parent AbortSignal is supported. `cancellable: false` hides the Cancel action.

These functions do not move CPU work to a worker or create a native process. Frontend work,
including hidden tasks, defers tray WebView suspension until it settles. The history of the
most recent hundred settled wrapper tasks survives WebView recreation in native memory;
it does not survive application exit. Invisible wrapper tasks are removed when settled.

## Connect an existing task service

Use `registerBackgroundTaskSource` for work whose execution and persistence already belong
to a feature. A source supplies a snapshot and a subscription and returns one disposer:

```ts
const dispose = registerBackgroundTaskSource(
  {
    id: "indexer",
    snapshot: () =>
      jobs.map((job) => ({
        id: job.id,
        title: job.title,
        status: job.status,
        execution: "native",
        updatedAt: job.updatedAt,
        visible: job.showInTaskWindow,
        progress: { completed: job.processed, total: job.total, unit: "items" },
        actions: [{ id: "cancel", label: "Cancel indexing", run: () => cancelJob(job.id) }],
      })),
    subscribe: (changed) => jobEvents.subscribe(changed),
  },
  lifetime.signal,
);
```

Source IDs must be unique. IDs inside different sources may overlap. A disposer and its
AbortSignal remove subscriptions and rows without cancelling underlying work. Register and
dispose sources with the application lifecycle; reconnect subscriptions and reconcile an
authoritative snapshot after WebView recreation. Registration subscribes before reading its
final snapshot, preventing an event gap. Old disposers cannot remove newer registrations.

Statuses are `running`, `paused`, `attention`, `done` and `cancelled`. Use `attention` for
failures or pending recovery. Actions have an ID, accessible label, enabled state and handler.
Only advertise operations the source supports. A `clear` action on settled tasks participates
in bulk clearing. Source-owned tasks are never discarded automatically by the task service.

`execution: "native"` means the actual operation survives destruction of this WebView and
the source can reconstruct its state afterwards. Use `webview` otherwise, even when the
operation calls native IPC but still relies on a JavaScript continuation to complete.

The default row supports messages, progress, errors and actions. Features needing richer
controls register a presentation with `registerTaskPresentation` from
`src/features/tasks/presentation.ts`. Pair both registrations and dispose them together.
The file-transfer adapter owns reconnect, resume, speed limits and temporary-file cleanup;
the common task window owns grouping, pagination, focus and geometry.

Unacknowledged remote staging-directory creation has a separate persisted
recovery ledger under `ssh/files/artifacts/retained/`. Its FULL SQLite transaction
records the original transfer, exact host/user/port, directory and generation,
creates an independent cleanup task and replaces the active generation together.
The ledger and owner index are outside normal transfer checkpoint prefixes.
Removing the original task cannot discard them. Missing task rows are rebuilt
from the ledger, whose settlement overrides stale cleanup/UI snapshots.

Only the matching server acknowledgement can change `unknown` to `created` or
`rejected`. A disconnect, missing/empty directory or helper metadata listing is
not settlement. Created generations allow validated empty-directory removal;
rejected generations require no remote I/O. A retained task is never resumable,
including one attributed to a plugin. Bounds are eight retained generations per
original transfer and 128 globally. This internal recovery model does not add a
public plugin RPC or grant control of a previous plugin runtime.

This is a workbench integration API. It does not grant a plugin additional permissions or
change the plugin protocol version. External plugin API stability is documented separately.

The task toolbar keeps batch controls in one menu. **Select tasks** adds a checkbox
beside each row; the selection bar offers batch removal or permanent deletion for
the selected state. Hidden work is excluded from selection. Mixed selections offer
separate removal and permanent deletion actions. **Force remove all tasks** and **Force remove all unfinished
tasks** ask for confirmation, request cancellation where a source supports it, and
move entries out of the active list. An uncancellable operation may continue under
its original owner while hidden. Removed entries stay under **Removed tasks** until
permanently deleted. Permanent deletion is available only there; for transfers it
keeps a durable deletion marker and retains ownership records until temporary data
is safely cleaned. Late progress or a restart cannot restore the row.

Expanded transfer details provide separate **Open source location** and **Open target
location** buttons. They open the parent directory through the existing file pane and
use the captured local endpoint or exact live SSH session. A disconnected remote is
never treated as a local path.
