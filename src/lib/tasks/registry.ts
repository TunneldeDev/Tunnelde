import { create } from "zustand";
import type { BackgroundTask, BackgroundTaskEntry, BackgroundTaskSource } from "./model";

export const useBackgroundTasks = create<{ items: readonly BackgroundTaskEntry[] }>(() => ({
  items: [],
}));

const sources = new Map<string, { token: symbol; items: readonly BackgroundTask[] }>();
const entries = new WeakMap<BackgroundTask, BackgroundTaskEntry>();
const managedVisibility = new Map<string, { token: symbol; state: "removed" | "deleted" }>();
function publish() {
  for (const [key, override] of managedVisibility) {
    const source = key.slice(0, key.indexOf(":"));
    if (sources.get(source)?.token !== override.token) managedVisibility.delete(key);
  }
  useBackgroundTasks.setState({
    items: [...sources].flatMap(([source, entry]) =>
      entry.items.flatMap((task) => {
        const key = `${source}:${task.id}`;
        let override = managedVisibility.get(key);
        if (override && override.token !== entry.token) {
          managedVisibility.delete(key);
          override = undefined;
        }
        const deleted = override?.state === "deleted";
        if (
          deleted &&
          (task.execution !== "webview" || !["running", "paused"].includes(task.status))
        )
          return [];
        let published = entries.get(task);
        const dismissed = override?.state === "removed" || task.dismissed;
        const visible = deleted ? false : task.visible;
        if (!published || published.dismissed !== dismissed || published.visible !== visible) {
          const actions = visible === false ? [] : [...(task.actions ?? [])];
          const currentToken = entry.token;
          if (visible !== false && !actions.some((action) => action.id === "forceRemove"))
            actions.push({
              id: "forceRemove",
              label: "",
              run: async () => {
                const current = useBackgroundTasks
                  .getState()
                  .items.find((item) => item.key === JSON.stringify([source, task.id]));
                if (!current || backgroundSourceToken(source) !== currentToken)
                  throw new Error("plugin.backgroundTasks.changed");
                if (["running", "paused"].includes(current.status)) {
                  const cancel = current.actions?.find(
                    (action) => action.id === "cancel" && !action.disabled,
                  );
                  if (cancel) await runBackgroundTaskAction(current, "cancel");
                }
                if (backgroundSourceToken(source) !== currentToken)
                  throw new Error("plugin.backgroundTasks.changed");
                managedVisibility.set(`${source}:${task.id}`, {
                  token: currentToken,
                  state: "removed",
                });
                publish();
              },
            });
          if (visible !== false && !actions.some((action) => action.id === "delete"))
            actions.push({
              id: "delete",
              label: "",
              disabled: !dismissed,
              run: async () => {
                const current = useBackgroundTasks
                  .getState()
                  .items.find((item) => item.key === JSON.stringify([source, task.id]));
                if (
                  !current ||
                  !current.dismissed ||
                  backgroundSourceToken(source) !== currentToken
                )
                  throw new Error("plugin.backgroundTasks.actionUnavailable");
                managedVisibility.set(`${source}:${task.id}`, {
                  token: currentToken,
                  state: "deleted",
                });
                publish();
              },
            });
          published = Object.freeze({
            ...task,
            actions: Object.freeze(actions),
            dismissed,
            visible,
            source,
            key: JSON.stringify([source, task.id]),
          });
          entries.set(task, published);
        }
        return [published];
      }),
    ),
  });
}

/** Explicit registration lifetime; an old disposer can never remove a new source. */
export function registerBackgroundTaskSource(
  source: BackgroundTaskSource,
  signal?: AbortSignal,
): () => void {
  const sourceId = source.id;
  if (signal?.aborted) return () => {};
  if (!/^[a-z][\w.-]{0,99}$/i.test(sourceId) || sourceId === "workbench" || sources.has(sourceId))
    throw new Error(`Invalid or duplicate background task source: ${sourceId}`);
  const token = Symbol(sourceId);
  let closed = false;
  let stop: (() => void) | undefined;
  // Reserve identity before calling user-supplied snapshot/subscribe callbacks.
  sources.set(sourceId, { token, items: [] });
  const read = () => {
    const items = source.snapshot();
    if (new Set(items.map((item) => item.id)).size !== items.length)
      throw new Error(`Duplicate background task ID in ${sourceId}`);
    return items.map((task) =>
      Object.freeze({
        ...task,
        progress: task.progress ? Object.freeze({ ...task.progress }) : undefined,
        actions: task.actions
          ? Object.freeze(task.actions.map((action) => Object.freeze({ ...action })))
          : undefined,
      }),
    );
  };
  const dispose = () => {
    if (closed) return;
    closed = true;
    signal?.removeEventListener("abort", dispose);
    if (sources.get(sourceId)?.token === token) sources.delete(sourceId);
    try {
      stop?.();
    } finally {
      publish();
    }
  };
  signal?.addEventListener("abort", dispose, { once: true });
  const refresh = () => {
    if (closed || sources.get(sourceId)?.token !== token) return;
    const items = read();
    if (closed || sources.get(sourceId)?.token !== token) return;
    sources.set(sourceId, { token, items });
    publish();
  };
  try {
    refresh();
    if (closed || signal?.aborted) {
      dispose();
      return dispose;
    }
    // Subscribe before the final snapshot to close the registration race.
    const unsubscribe = source.subscribe(refresh);
    stop = unsubscribe;
    // A synchronous callback can have disposed this source before subscribe returns.
    if (closed) {
      stop = undefined;
      unsubscribe();
      return dispose;
    }
    refresh();
    if (signal?.aborted) dispose();
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}

const managedToken = Symbol("workbench");
export function publishManagedTasks(items: readonly BackgroundTask[]): void {
  sources.set("workbench", {
    token: managedToken,
    items: items.map((task) =>
      Object.freeze({
        ...task,
        progress: task.progress ? Object.freeze({ ...task.progress }) : undefined,
        actions: task.actions
          ? Object.freeze(task.actions.map((action) => Object.freeze({ ...action })))
          : undefined,
      }),
    ),
  });
  publish();
}
export function backgroundSourceToken(id: string): symbol | undefined {
  return sources.get(id)?.token;
}
// Lock across progress publications, but never across replacement source generations.
const pendingActions = new Map<symbol, Set<string>>();
/** Resolve the exact published entry at the final synchronous action boundary. */
export function runBackgroundTaskAction(
  entry: BackgroundTaskEntry,
  actionId: string,
): Promise<unknown> {
  const current = useBackgroundTasks.getState().items.find((item) => item.key === entry.key);
  if (current !== entry || current.visible === false)
    throw new Error("plugin.backgroundTasks.changed");
  const action = current.actions?.find((item) => item.id === actionId);
  if (!action || action.disabled) throw new Error("plugin.backgroundTasks.actionUnavailable");
  const token = backgroundSourceToken(current.source);
  if (!token) throw new Error("plugin.backgroundTasks.changed");
  const actionKey = JSON.stringify([current.id, actionId]);
  let pending = pendingActions.get(token);
  if (!pending) {
    pending = new Set();
    pendingActions.set(token, pending);
  }
  if (pending.has(actionKey)) throw new Error("plugin.backgroundTasks.busy");
  pending.add(actionKey);
  const release = () => {
    pending.delete(actionKey);
    if (!pending.size) pendingActions.delete(token);
  };
  try {
    return Promise.resolve(action.run()).finally(release);
  } catch (error) {
    release();
    throw error;
  }
}
