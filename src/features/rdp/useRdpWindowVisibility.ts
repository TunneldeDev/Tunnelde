import { useEffect, useState, useSyncExternalStore } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@/lib/api/ipc";

function subscribe(refresh: () => void) {
  document.addEventListener("visibilitychange", refresh);
  return () => document.removeEventListener("visibilitychange", refresh);
}
const documentVisible = () => !document.hidden;

/** WebView2 can keep visibilityState visible while its Win32 window is iconic.
 * Focus changes alone do not imply minimization, including split workspaces. */
export function useRdpWindowVisibility() {
  const visible = useSyncExternalStore(subscribe, documentVisible);
  const [minimized, setMinimized] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const owner = getCurrentWindow();
    let revision = 0;
    let disposed = false;
    const refresh = () => {
      if (disposed) return;
      const request = ++revision;
      void owner.isMinimized().then(
        (value) => {
          if (!disposed && revision === request) setMinimized(value);
        },
        () => {
          if (!disposed && revision === request) setMinimized(false);
        },
      );
    };
    const resized = owner.onResized(refresh);
    void resized.then(refresh, refresh);
    window.addEventListener("blur", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      disposed = true;
      window.removeEventListener("blur", refresh);
      window.removeEventListener("focus", refresh);
      void resized.then((stop) => stop()).catch(() => undefined);
    };
  }, []);
  return visible && !minimized;
}
