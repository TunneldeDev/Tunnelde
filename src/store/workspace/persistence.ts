import { api } from "@/lib/api/ipc";
import type { TabRecord } from "@/lib/api/types";
import { useWorkspace } from "./index";
import { serializeWorkspace } from "./serialize";
import type { WorkspaceStore, WorkspaceTab } from "./model";

// A temporary navigation may outlive the autosave debounce. Project out only its
// exact tab and focus change. Other tabs and unrelated saves remain current.
const visits = new WeakMap<
  WorkspaceTab,
  {
    created: boolean;
    paneId: string;
    previous: string | null;
    activePaneId: string;
  }
>();

/** Revealing a background view must not start a fresh remote sampling loop. */
export function isTemporaryReveal(tab: WorkspaceTab) {
  const visit = visits.get(tab);
  return !!visit && !visit.created;
}

export function temporaryVisit(tabId: string, before: WorkspaceStore) {
  const current = useWorkspace.getState();
  const tab = current.tabs.find((item) => item.id === tabId);
  const pane = current.panes.find((item) => item.tabIds.includes(tabId));
  if (!tab || !pane) return;
  visits.set(tab, {
    created: !before.tabs.includes(tab),
    paneId: pane.id,
    previous: before.panes.find((item) => item.id === pane.id)?.activeId ?? null,
    activePaneId: before.activePaneId,
  });
  return (keep: boolean) => {
    visits.delete(tab);
    const state = useWorkspace.getState();
    // Explicit handoff is an ordinary navigation, including the next autosave.
    if (keep && state.tabs.includes(tab) && state.activeId === tabId) state.activate(tabId);
  };
}

export function persistWorkspace(): void {
  void api.saveTabs(workspaceRecords()).catch(() => undefined);
}

export function workspaceRecords(): TabRecord[] {
  const state = useWorkspace.getState();
  const tab = state.tabs.find((item) => visits.has(item));
  const visit = tab && visits.get(tab);
  if (!tab || !visit) return serializeWorkspace(state);
  const tabs = visit.created ? state.tabs.filter((item) => item !== tab) : state.tabs;
  const panes = state.panes.map((pane) => {
    if (pane.id !== visit.paneId) return pane;
    const tabIds = visit.created ? pane.tabIds.filter((id) => id !== tab.id) : pane.tabIds;
    const previous = visit.previous && tabIds.includes(visit.previous) ? visit.previous : null;
    return { ...pane, tabIds, activeId: pane.activeId === tab.id ? previous : pane.activeId };
  });
  const activePaneId =
    state.activeId === tab.id && panes.some((pane) => pane.id === visit.activePaneId)
      ? visit.activePaneId
      : state.activePaneId;
  return serializeWorkspace({ tabs, panes, layout: state.layout, activePaneId });
}
