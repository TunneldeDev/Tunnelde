import { isFloatingRect } from "@/lib/layout/floatingPanel";
import { canFloatTab } from "@/lib/plugins/workspace/presentation";
import { nextPanelOrder } from "./panelPresentation";

import {
  measurePane,
  measureSidebar,
  measureWorkspace,
  sidebarViewOf,
} from "@/lib/session/workspace/sidebarDock";
import { useNavigation } from "@/store/workspace/navigation";
import type { StoreApi } from "zustand";
import { useWorkspace } from ".";
import { materializeSidebar } from "../workspace/insert";
import {
  dropTab,
  insertAt,
  linearLayout,
  mapLayout,
  paneSizeInLayout,
  pruneLayout,
  restoreFocusAfterMove,
  settle,
  visibleWorkspaceLayout,
} from "../workspace/layout";
import { type WorkspaceLayout, type WorkspacePane, type WorkspaceStore } from "../workspace/model";
export function layoutActions(
  set: StoreApi<WorkspaceStore>["setState"],
): Pick<
  WorkspaceStore,
  | "reorder"
  | "splitTab"
  | "resizeSplit"
  | "resizeSplits"
  | "moveTab"
  | "reorderTab"
  | "floatTab"
  | "dockPane"
  | "setFloatingBounds"
  | "closePane"
> {
  return {
    reorder: (from, to) =>
      set((state) => {
        const origin = state.panes.find((item) => item.id === state.activePaneId);
        if (!origin || from === to || from < 0 || to < 0) {
          return state;
        }
        if (from >= origin.tabIds.length || to >= origin.tabIds.length) {
          return state;
        }
        const tabIds = [...origin.tabIds];
        const [moved] = tabIds.splice(from, 1);
        if (!moved) {
          return state;
        }
        tabIds.splice(to, 0, moved);
        return {
          panes: state.panes.map((item) => (item.id === origin.id ? { ...item, tabIds } : item)),
        };
      }),

    splitTab: (tabId, direction, position = "after", targetPaneId, preferredSize) => {
      useWorkspace.getState().keepTab(tabId);
      const view = sidebarViewOf(tabId);
      if (view) useNavigation.getState().rememberSidebar(view);
      set((current) => {
        if (
          targetPaneId &&
          targetPaneId !== "root" &&
          !current.panes.some((item) => item.id === targetPaneId)
        )
          return current;
        const state = materializeSidebar(current, tabId);
        const source = state.panes.find((item) => item.tabIds.includes(tabId));
        const target = state.panes.find((item) => item.id === (targetPaneId ?? source?.id));
        if (!source || (targetPaneId !== "root" && !target)) return state;
        if (source.tabIds.length <= 1 && (state.panes.length === 1 || source.id === target?.id))
          return state;
        const created: WorkspacePane = {
          id: `pane-${crypto.randomUUID()}`,
          tabIds: [tabId],
          activeId: tabId,
        };
        const panes = [...dropTab(state.panes, tabId), created];
        let ratio = 0.5;
        {
          const size = preferredSize
            ? { ...preferredSize, fromSidebar: false }
            : view
              ? measureSidebar(view)
              : source.id !== target?.id &&
                  source.tabIds.filter((id) => !state.tabs.find((tab) => tab.id === id)?.hidden)
                    .length === 1
                ? measurePane(source.id)
                : null;
          const workspaceSize = measureWorkspace();
          if (size) {
            const rootSize = workspaceSize
              ? {
                  width:
                    workspaceSize.width +
                    ("fromSidebar" in size && size.fromSidebar ? size.width : 0),
                  height: workspaceSize.height,
                }
              : null;
            const surviving = state.panes.filter(
              (item) => item.id !== source.id || source.tabIds.length > 1 || source.locked,
            );
            const futureLayout = visibleWorkspaceLayout(state.layout, surviving, state.tabs);
            const targetSize =
              targetPaneId === "root"
                ? rootSize
                : rootSize && target
                  ? paneSizeInLayout(futureLayout, target.id, rootSize)
                  : target
                    ? measurePane(target.id)
                    : null;
            const total = direction === "row" ? targetSize?.width : targetSize?.height;
            const requestedSize = direction === "row" ? size.width : size.height;
            if (total && total > 4 && Number.isFinite(requestedSize) && requestedSize > 0) {
              const fraction = Math.max(0.15, Math.min(0.85, requestedSize / (total - 4)));
              ratio = position === "before" ? fraction : 1 - fraction;
            }
          }
        }
        let layout =
          pruneLayout(state.layout, new Set(state.panes.map((item) => item.id))) ??
          linearLayout(state.panes, state.split ?? "row");
        const wrap = (node: WorkspaceLayout): WorkspaceLayout => ({
          kind: "split",
          id: crypto.randomUUID(),
          direction,
          ratio,
          first: position === "before" ? { kind: "pane", paneId: created.id } : node,
          second: position === "before" ? node : { kind: "pane", paneId: created.id },
        });
        layout =
          targetPaneId === "root"
            ? wrap(layout)
            : mapLayout(layout, (node) =>
                node.kind === "pane" && node.paneId === target?.id ? wrap(node) : node,
              );
        return { tabs: state.tabs, ...settle(panes, created.id, direction, layout, state.tabs) };
      });
    },

    resizeSplit: (id, ratio) => {
      if (!Number.isFinite(ratio)) return;
      set((state) => ({
        layout: mapLayout(state.layout, (node) =>
          node.kind === "split" && node.id === id
            ? { ...node, ratio: Math.max(0.15, Math.min(0.85, ratio)) }
            : node,
        ),
      }));
    },
    resizeSplits: (ratios) => {
      set((state) => ({
        layout: mapLayout(state.layout, (node) => {
          if (node.kind !== "split") return node;
          const ratio = ratios[node.id];
          return typeof ratio === "number" && Number.isFinite(ratio)
            ? { ...node, ratio: Math.max(0.15, Math.min(0.85, ratio)) }
            : node;
        }),
      }));
    },
    moveTab: (tabId, targetPaneId, beforeTabId) => {
      useWorkspace.getState().keepTab(tabId);
      const view = sidebarViewOf(tabId);
      if (view) useNavigation.getState().rememberSidebar(view);
      set((current) => {
        if (!current.panes.some((item) => item.id === targetPaneId)) return current;
        const state = materializeSidebar(current, tabId);
        const source = state.panes.find((item) => item.tabIds.includes(tabId));
        const target = state.panes.find((item) => item.id === targetPaneId);
        const tab = state.tabs.find((item) => item.id === tabId);
        if (target?.floating && tab && !canFloatTab(tab)) return current;
        if (!source || !target) {
          return state;
        }
        const panes = dropTab(state.panes, tabId).map((item) =>
          item.id === targetPaneId
            ? {
                ...item,
                tabIds: insertAt(item.tabIds, tabId, beforeTabId ?? null),
                activeId: tabId,
              }
            : item,
        );
        return {
          tabs: state.tabs,
          ...settle(panes, targetPaneId, state.split, state.layout, state.tabs),
        };
      });
    },

    reorderTab: (tabId, beforeTabId) => {
      useWorkspace.getState().keepTab(tabId);
      set((state) => {
        const origin = state.panes.find((item) => item.tabIds.includes(tabId));
        if (!origin || tabId === beforeTabId) {
          return state;
        }
        const tabIds = insertAt(origin.tabIds, tabId, beforeTabId);
        return {
          panes: state.panes.map((item) => (item.id === origin.id ? { ...item, tabIds } : item)),
        };
      });
    },

    floatTab: (tabId) => {
      restoreFocusAfterMove();
      set((state) => {
        const tab = state.tabs.find((item) => item.id === tabId);
        const source = state.panes.find((item) => item.tabIds.includes(tabId));
        // Sidebar contributions use the same PanelFrame through their own adapter.
        if (!tab || !source || tab.kind === "sidebar" || !canFloatTab(tab) || source.floating)
          return state;
        const created: WorkspacePane = {
          id: `pane-${crypto.randomUUID()}`,
          tabIds: [tabId],
          activeId: tabId,
          floating: { bounds: null, returnPaneId: source.id, order: nextPanelOrder() },
        };
        const tabs = state.tabs.map((item) =>
          item.id === tabId ? { ...item, preview: false } : item,
        );
        return {
          tabs,
          ...settle(
            [...dropTab(state.panes, tabId), created],
            created.id,
            state.split,
            state.layout,
            tabs,
          ),
        };
      });
    },

    dockPane: (paneId) => {
      restoreFocusAfterMove();
      set((state) => {
        const source = state.panes.find((item) => item.id === paneId);
        if (!source?.floating) return state;
        const target =
          state.panes.find((item) => item.id === source.floating?.returnPaneId && !item.floating) ??
          state.panes.find((item) => !item.floating);
        if (!target) return state;
        const panes = state.panes
          .filter((item) => item.id !== paneId)
          .map((item) =>
            item.id === target.id
              ? { ...item, tabIds: [...item.tabIds, ...source.tabIds], activeId: source.activeId }
              : item,
          );
        return settle(panes, target.id, state.split, state.layout, state.tabs);
      });
    },

    setFloatingBounds: (paneId, bounds) => {
      if (bounds && !isFloatingRect(bounds)) return;
      set((state) => ({
        panes: state.panes.map((item) =>
          item.id === paneId && item.floating
            ? { ...item, floating: { ...item.floating, bounds } }
            : item,
        ),
      }));
    },

    closePane: (paneId) => {
      set((state) => {
        if (state.panes.length <= 1) {
          return state;
        }
        const closing = state.panes.find((item) => item.id === paneId);
        if (!closing) {
          return state;
        }
        const index = state.panes.findIndex((item) => item.id === paneId);
        const candidates = [
          ...state.panes.slice(0, index).reverse(),
          ...state.panes.slice(index + 1),
        ];
        const target =
          candidates.find(
            (item) =>
              !item.floating &&
              (item.tabIds.length === 0 ||
                item.tabIds.some((id) => state.tabs.some((tab) => tab.id === id && !tab.hidden))),
          ) ?? candidates.find((item) => !item.floating);
        if (!target) {
          return state;
        }
        // A panel's close button and Close Pane must both collapse it in its
        // remembered slot. Moving it with ordinary pages would reopen it in
        // the neighbouring group and lose its original docking position.
        const panelIds = new Set(
          state.tabs
            .filter((tab) => tab.kind === "sidebar" && closing.tabIds.includes(tab.id))
            .map((tab) => tab.id),
        );
        const moved = closing.tabIds.filter((id) => !panelIds.has(id));
        const panes = state.panes.flatMap((item) => {
          if (item.id === paneId)
            return panelIds.size
              ? [
                  {
                    ...item,
                    tabIds: closing.tabIds.filter((id) => panelIds.has(id)),
                    activeId: null,
                  },
                ]
              : [];
          return [item.id === target.id ? { ...item, tabIds: [...item.tabIds, ...moved] } : item];
        });
        const tabs = state.tabs.map((tab) =>
          panelIds.has(tab.id)
            ? { ...tab, hidden: true }
            : moved.includes(tab.id) && tab.preview
              ? { ...tab, preview: false }
              : tab,
        );
        return { tabs, ...settle(panes, target.id, state.split, state.layout, tabs) };
      });
    },
  };
}
