import { useMemo, useSyncExternalStore } from "react";
import { parsePluginSidebar, type PluginSidebarView } from "@/lib/plugins/workspace/sidebars";
import type { BuiltinSidebarView } from "@/store/workspace/navigation";
import { habitStorage, subscribeHabits } from "./storage";

export const ACTIVITY_VIEWS = [
  "hosts",
  "forwarding",
  "tasks",
  "knownHosts",
  "plugins",
] as const satisfies readonly BuiltinSidebarView[];
export type ActivityItem =
  (typeof ACTIVITY_VIEWS)[number] | PluginSidebarView | "quickAccess" | "settings";

const key = "tunnelde.panels.hiddenActivityItems";
const snapshot = () => habitStorage.getItem(key);

// Keep absent contributions by identity. Discovery runs after habit restoration.
function readHidden(raw: string | null): Set<ActivityItem> {
  const hidden = new Set<ActivityItem>();
  if (!raw) return hidden;
  try {
    const ids: unknown = JSON.parse(raw);
    if (Array.isArray(ids)) {
      for (const id of ids) {
        if (
          typeof id === "string" &&
          (id === "quickAccess" ||
            id === "settings" ||
            ACTIVITY_VIEWS.some((view) => view === id) ||
            parsePluginSidebar(id))
        )
          hidden.add(id as ActivityItem);
      }
    }
  } catch {
    // A malformed entry must leave the bar usable.
  }
  return hidden;
}

export function useHiddenActivityItems() {
  const raw = useSyncExternalStore(subscribeHabits, snapshot);
  return useMemo(() => readHidden(raw), [raw]);
}

/** An omitted item restores only activity icons, including temporarily absent plugins. */
export function saveActivityVisibility(item?: ActivityItem, visible = true) {
  const hidden = item ? readHidden(snapshot()) : new Set<ActivityItem>();
  if (item) {
    if (visible) hidden.delete(item);
    else hidden.add(item);
  }
  if (!hidden.size) return habitStorage.removeItem(key);
  const value = JSON.stringify([...hidden]);
  // IDs are ASCII. Respect the native per-value byte limit before queuing a snapshot.
  if (value.length > 65_536) throw new Error("Activity bar preferences too large");
  habitStorage.setItem(key, value);
}
