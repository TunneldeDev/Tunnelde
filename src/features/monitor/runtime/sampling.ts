import { useEffect, useSyncExternalStore } from "react";

import { useMonitor } from "@/store/monitor/monitor";
import { useSettings } from "@/store/preferences/settings";
import { nativeMonitor } from "./native";

interface Poller {
  consumers: number;
  timer: number | undefined;
  busy: boolean;
  tick: () => Promise<void>;
  visibility: () => void;
  unsubscribeSettings: () => void;
}

const pollers = new Map<string, Poller>();

function samplingInterval() {
  const settings = useSettings.getState().settings;
  return Math.max(1000, settings.monitorIntervalMs, settings.lightweightMode ? 5000 : 0);
}

/** Refresh only an already-owned visible sampler, never create a hidden consumer. */
export function refreshRemoteMonitor(sessionId: string): void {
  const native = nativeMonitor();
  if (native) {
    if (useMonitor.getState().entries[sessionId]?.recording?.paused)
      throw new Error("plugin.monitor.inactive");
    return native.control(sessionId, { action: "refresh" });
  }
  const poller = pollers.get(sessionId);
  if (!poller || document.visibilityState !== "visible") throw new Error("plugin.monitor.inactive");
  void poller.tick();
}

/** Browser/debugger fixtures have no native recorder. Keep a single request in flight. */
export function subscribeRemoteMonitor(sessionId: string): () => void {
  let poller = pollers.get(sessionId);
  if (!poller) {
    const next: Poller = {
      consumers: 0,
      timer: undefined,
      busy: false,
      unsubscribeSettings: () => {},
      tick: async () => {
        if (
          next.busy ||
          pollers.get(sessionId) !== next ||
          document.visibilityState !== "visible"
        ) {
          return;
        }
        window.clearTimeout(next.timer);
        next.busy = true;
        try {
          await useMonitor.getState().sample(sessionId);
        } finally {
          next.busy = false;
          if (pollers.get(sessionId) === next && document.visibilityState === "visible") {
            next.timer = window.setTimeout(() => void next.tick(), samplingInterval());
          }
        }
      },
      visibility: () => {
        window.clearTimeout(next.timer);
        if (document.visibilityState === "visible") {
          void next.tick();
        }
      },
    };
    poller = next;
    pollers.set(sessionId, next);
    next.unsubscribeSettings = useSettings.subscribe((state, previous) => {
      if (
        state.settings.monitorIntervalMs === previous.settings.monitorIntervalMs &&
        state.settings.lightweightMode === previous.settings.lightweightMode
      )
        return;
      window.clearTimeout(next.timer);
      // A pending sample finishes first, then schedules with the latest value.
      if (!next.busy && document.visibilityState === "visible") {
        next.timer = window.setTimeout(() => void next.tick(), samplingInterval());
      }
    });
    document.addEventListener("visibilitychange", next.visibility);
    void next.tick();
  }
  poller.consumers += 1;
  const current = poller;
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    current.consumers -= 1;
    if (current.consumers === 0) {
      window.clearTimeout(current.timer);
      document.removeEventListener("visibilitychange", current.visibility);
      current.unsubscribeSettings();
      pollers.delete(sessionId);
      // The transport can finish later; it must not publish a sample after its last owner left.
      useMonitor.getState().retire(sessionId);
    }
  };
}

function observeVisibility(changed: () => void) {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
}

const inactive = () => () => {};

// The overview may still be receiving lightweight frames for this connection.
// Keep the mounted chart quiet until its own view is visible again.
export function useMonitorEntry(sessionId: string, visible: boolean) {
  return useSyncExternalStore(
    visible ? useMonitor.subscribe : inactive,
    () => useMonitor.getState().entries[sessionId],
  );
}

export function useRemoteMonitor(
  sessionId: string,
  enabled: boolean,
  source: "overview" | "panel" | "page" = "overview",
): boolean {
  const visible = useSyncExternalStore(
    observeVisibility,
    () => document.visibilityState === "visible",
  );
  useEffect(() => {
    const native = nativeMonitor();
    if (!enabled) return;
    if (native) {
      if (source !== "page") return native.register({ id: sessionId, source, visible: true });
      return;
    }
    return subscribeRemoteMonitor(sessionId);
  }, [enabled, sessionId, source]);
  return visible && enabled;
}
