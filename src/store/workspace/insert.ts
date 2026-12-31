import { canFloatTab } from "@/lib/plugins/workspace/presentation";
import { panelPresentation } from "./panelPresentation";
import { useEditors } from "../editors";
import { sidebarTitle, sidebarViewOf } from "@/lib/session/workspace/sidebarDock";
import { addTabTo, dropTab, settle, withActiveTab } from "./layout";
import type { WorkspaceStore, WorkspaceTab } from "./model";

export function insert(
  state: WorkspaceStore,
  input: WorkspaceTab,
  options?: { replaceHostPreview?: boolean; fromHostId?: string },
): Partial<WorkspaceStore> {
  const existing = state.tabs.find((item) => item.id === input.id);
  const tab: WorkspaceTab = {
    ...input,
    preview: input.preview ?? (existing ? (existing.preview ?? false) : true),
  };
  const placed = state.panes.find((item) => item.tabIds.includes(tab.id));
  const preferredOwner =
    placed?.id ?? state.panes.find((item) => item.locked)?.id ?? state.activePaneId;
  const ownerId =
    !canFloatTab(tab) && state.panes.find((item) => item.id === preferredOwner)?.floating
      ? (state.panes.find((item) => !item.floating)?.id ?? preferredOwner)
      : preferredOwner;
  // Reopening the active preview is the user's second click: keep it open.
  const keepExisting = existing && (!tab.preview || placed?.activeId === tab.id);
  const owner = state.panes.find((item) => item.id === ownerId);
  const from = options?.fromHostId ?? tab.hostId;
  const replacePreviewId = options?.replaceHostPreview && from ? `host:${from}` : undefined;
  const replaced =
    !existing && (tab.preview || replacePreviewId !== undefined)
      ? state.tabs.find(
          (item) =>
            item.preview &&
            (replacePreviewId === undefined || item.id === replacePreviewId) &&
            !item.pinned &&
            !item.hidden &&
            owner?.tabIds.includes(item.id) &&
            !useEditors.getState().isDirty(item.id),
        )
      : undefined;
  if (replaced?.kind === "editor") useEditors.getState().discard(replaced.id);
  const tabs = existing
    ? state.tabs.map((item) =>
        item.id === tab.id
          ? { ...item, ...tab, pinned: item.pinned, preview: keepExisting ? false : item.preview }
          : item,
      )
    : [
        ...state.tabs
          .filter((item) => item.id !== replaced?.id)
          .map((item) =>
            tab.preview && item.preview && owner?.tabIds.includes(item.id)
              ? { ...item, preview: false }
              : item,
          ),
        tab,
      ];
  const panes =
    placed && placed.id === ownerId
      ? withActiveTab(state.panes, ownerId, tab.id)
      : placed
        ? addTabTo(dropTab(state.panes, tab.id), ownerId, tab.id)
        : replaced
          ? state.panes.map((item) =>
              item.id === ownerId
                ? {
                    ...item,
                    tabIds: item.tabIds.map((id) => (id === replaced.id ? tab.id : id)),
                    activeId: tab.id,
                  }
                : item,
            )
          : addTabTo(state.panes, ownerId, tab.id);
  return { tabs, ...settle(panes, ownerId, state.split, state.layout, tabs) };
}

export function materializeSidebar(state: WorkspaceStore, id: string): WorkspaceStore {
  const view = sidebarViewOf(id);
  if (!view) return state;
  panelPresentation(view).getState().close();
  panelPresentation(view).getState().setPreferred("workspace");
  const existing = state.tabs.find((tab) => tab.id === id);
  if (existing)
    return existing.hidden ? { ...state, ...insert(state, { ...existing, hidden: false }) } : state;
  return {
    ...state,
    ...insert(state, {
      id,
      kind: "sidebar",
      title: sidebarTitle(view),
      hostId: null,
      pinned: false,
      preview: false,
    }),
  };
}
