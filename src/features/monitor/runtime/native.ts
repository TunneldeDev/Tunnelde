import type { MonitorAction, MonitorClient, MonitorView } from "@/lib/api/monitor";
import { reportError } from "@/lib/diagnostics";
import { nativeEvents } from "@/lib/events/native";
import { useMonitor } from "@/store/monitor/monitor";
import { useSsh } from "@/store/session/ssh";
import { useWorkspace } from "@/store/workspace";

const EMPTY: MonitorView = { open: false, visible: false, overview: false };
type Registration = { id: string; source: "overview" | "panel"; visible: boolean };
type Reader = { view: MonitorView; reading: boolean; dirty: boolean; revision: number };
let current: ReturnType<typeof createBridge> | undefined;

function sameView(a: MonitorView, b: MonitorView) {
  return a.open === b.open && a.visible === b.visible && a.overview === b.overview;
}

function createBridge(client: MonitorClient) {
  const lifetime = new AbortController();
  const views = new Set<Registration>();
  const readers = new Map<string, Reader>();
  const pending = new Map<string, Promise<void>>();
  let queued = false;
  const valid = (id: string, reader: Reader) =>
    !lifetime.signal.aborted && readers.get(id) === reader;
  const active = (reader: Reader) => reader.view.visible || reader.view.overview;

  // Only pull when a consumer can draw. Coalesce invalidations during a slow
  // projection and reject a response for an old view, range or session.
  async function read(id: string) {
    const reader = readers.get(id);
    if (!reader || !active(reader) || pending.has(id)) return;
    if (reader.reading) {
      reader.dirty = true;
      return;
    }
    reader.reading = true;
    try {
      do {
        reader.dirty = false;
        const revision = reader.revision;
        try {
          const frame = await client.frame(id);
          if (valid(id, reader) && reader.revision === revision && active(reader) && frame) {
            useMonitor.getState().publish(id, frame);
          }
        } catch (error) {
          if (valid(id, reader) && reader.revision === revision && active(reader)) {
            useMonitor.getState().failed(id, error);
          }
        }
      } while (valid(id, reader) && reader.dirty && active(reader) && !pending.has(id));
    } finally {
      reader.reading = false;
    }
  }

  function send(id: string, request: Parameters<MonitorClient["control"]>[1]) {
    const reader = readers.get(id);
    const revision = reader ? ++reader.revision : 0;
    // The release of the previous owner must reach native before a reopen.
    const task = (pending.get(id) ?? Promise.resolve()).then(async () => {
      if (lifetime.signal.aborted) return;
      try {
        await client.control(id, request);
      } catch (error) {
        if (reader && valid(id, reader) && revision === reader.revision) {
          useMonitor.getState().failed(id, error);
        }
        return;
      } finally {
        if (pending.get(id) === task) pending.delete(id);
      }
      if (reader && valid(id, reader) && revision === reader.revision) void read(id);
    });
    pending.set(id, task);
  }

  function sync() {
    queued = false;
    if (lifetime.signal.aborted) return;
    const documentVisible = document.visibilityState === "visible";
    const desired = new Map<string, MonitorView>();
    const alive = new Set(useSsh.getState().sessions.map((session) => session.id));
    // Inactive tabs may not be mounted after restoring the tray checkpoint.
    // The workspace owns their lifetime, not the lazily mounted React tree.
    const { tabs, panes } = useWorkspace.getState();
    const shown = new Set(panes.map((pane) => pane.activeId));
    for (const tab of tabs) {
      if (tab.kind !== "monitor") continue;
      const id = tab.id.slice("monitor:".length);
      if (alive.has(id)) {
        desired.set(id, {
          open: true,
          visible: documentVisible && !tab.hidden && shown.has(tab.id),
          overview: false,
        });
      }
    }
    for (const { id, source, visible } of views) {
      if (!alive.has(id)) continue;
      const view = desired.get(id) ?? { ...EMPTY };
      if (source === "overview") {
        view.overview ||= documentVisible && visible;
      } else if (source === "panel") {
        view.open = true;
        view.visible ||= documentVisible && visible;
      }
      if (view.open || view.overview) desired.set(id, view);
    }
    for (const id of readers.keys()) {
      if (desired.has(id)) continue;
      readers.delete(id);
      if (alive.has(id)) send(id, { action: "view", view: EMPTY });
    }
    for (const [id, view] of desired) {
      const reader = readers.get(id);
      if (reader && sameView(reader.view, view)) continue;
      if (reader) reader.view = view;
      else readers.set(id, { view, dirty: false, reading: false, revision: 0 });
      send(id, { action: "view", view });
    }
  }

  function schedule() {
    if (queued) return;
    queued = true;
    queueMicrotask(sync);
  }

  const stopWorkspace = useWorkspace.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs || state.panes !== previous.panes) schedule();
  });
  const stopSessions = useSsh.subscribe((state, previous) => {
    if (state.sessions === previous.sessions) return;
    for (const id of readers.keys()) {
      if (!state.sessions.some((session) => session.id === id)) readers.delete(id);
    }
    schedule();
  });
  document.addEventListener("visibilitychange", sync, { signal: lifetime.signal });
  let retry: number | undefined;
  const listen = () => {
    void nativeEvents.on("monitor://changed", read, lifetime.signal).then(
      () => {
        for (const id of readers.keys()) void read(id);
      },
      (error) => {
        if (lifetime.signal.aborted) return;
        reportError("monitor", "subscribe", error);
        retry = window.setTimeout(listen, 3000);
      },
    );
  };
  listen();
  sync();
  return {
    register(view: Registration) {
      views.add(view);
      schedule();
      return () => {
        views.delete(view);
        schedule();
      };
    },
    control(id: string, request: MonitorAction) {
      const reader = readers.get(id);
      if (!reader?.view.visible || document.visibilityState !== "visible") {
        throw new Error("plugin.monitor.inactive");
      }
      send(id, request);
    },
    dispose() {
      lifetime.abort();
      window.clearTimeout(retry);
      stopSessions();
      stopWorkspace();
      readers.clear();
      views.clear();
    },
  };
}

export function startNativeMonitoring(client: MonitorClient) {
  const bridge = createBridge(client);
  current = bridge;
  return () => {
    if (current === bridge) current = undefined;
    bridge.dispose();
  };
}

export const nativeMonitor = () => current;
