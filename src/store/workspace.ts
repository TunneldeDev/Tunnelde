import { panelSessionIds, releaseClosedPanelSessions } from "@/lib/session/panelLifecycle";
import { create } from "zustand";
import { isFloatingRect } from "@/lib/layout/floatingPanel";
import { canFloatTab } from "@/lib/plugins/presentation";
import { panelPresentation, nextPanelOrder } from "./panelPresentation";

import { api } from "@/lib/api/ipc";
import type { TabRecord } from "@/lib/api/types";

export type { SplitDirection } from "@/lib/layout/types";
import { fileName, useEditors, restoreEditorDraft } from "@/store/editors";

import { useDialogs } from "@/store/dialogs";
import i18n from "@/i18n/i18n";
import { useNavigation } from "@/store/navigation";
import {
  sidebarTabId,
  sidebarViewOf,
  measureSidebar,
  measureWorkspace,
  measurePane,
} from "@/lib/session/sidebarDock";

export type {
  FilePaneOptions,
  OpenTabOptions,
  PageKind,
  PanePosition,
  WorkspaceLayout,
  WorkspacePane,
  WorkspaceStore,
  WorkspaceTab,
} from "./workspace/model";
export { FIRST_PANE, PAGE_TITLES, SUPPORTED_KINDS } from "./workspace/model";
export {
  dropTab,
  linearLayout,
  mapLayout,
  paneSizeInLayout,
  pane,
  insertAt,
  pruneLayout,
  readLayout,
  restoreFocusAfterMove,
  settle,
  visibleWorkspaceLayout,
  withActiveTab,
} from "./workspace/layout";
import {
  dropTab,
  linearLayout,
  mapLayout,
  paneSizeInLayout,
  pane,
  insertAt,
  pruneLayout,
  restoreFocusAfterMove,
  settle,
  visibleWorkspaceLayout,
  withActiveTab,
} from "./workspace/layout";
import { hydrateWorkspace } from "./workspace/hydrate";
import { insert, materializeSidebar } from "./workspace/insert";
import {
  FIRST_PANE,
  PAGE_TITLES,
  type WorkspaceLayout,
  type WorkspacePane,
  type WorkspaceStore,
  type WorkspaceTab,
} from "./workspace/model";
import { serializeWorkspace } from "./workspace/serialize";

export const useWorkspace = create<WorkspaceStore>((set) => {
  return {
    tabs: [],
    panes: [pane(FIRST_PANE)],
    activePaneId: FIRST_PANE,
    activeId: null,
    split: null,
    layout: { kind: "pane", paneId: FIRST_PANE },

    openSidebar: (view) => {
      useNavigation.getState().rememberSidebar(view);
      set((state) => {
        const id = sidebarTabId(view);
        const next = materializeSidebar(state, id);
        const owner = next.panes.find((item) => item.tabIds.includes(id));
        return owner
          ? {
              ...next,
              ...settle(
                withActiveTab(next.panes, owner.id, id),
                owner.id,
                next.split,
                next.layout,
                next.tabs,
              ),
            }
          : state;
      });
    },

    toggleDockedSidebar: (view) => {
      const id = sidebarTabId(view);
      const state = useWorkspace.getState();
      const tab = state.tabs.find((item) => item.id === id);
      const owner = state.panes.find((item) => item.tabIds.includes(id));
      if (!tab || !owner) return;
      if (tab.hidden || owner.activeId !== id) {
        state.activate(id);
        return;
      }
      set((current) => {
        const tabs = current.tabs.map((item) =>
          item.id === id ? { ...item, hidden: true } : item,
        );
        return {
          tabs,
          ...settle(current.panes, current.activePaneId, current.split, current.layout, tabs),
        };
      });
    },

    forgetSidebar: (view) => {
      panelPresentation(view).getState().close();
      const id = sidebarTabId(view);
      set((state) => {
        const tabs = state.tabs.filter((tab) => tab.id !== id);
        return {
          tabs,
          ...settle(dropTab(state.panes, id), state.activePaneId, state.split, state.layout, tabs),
        };
      });
    },

    hideTab: (id) => {
      set((state) => {
        const tab = state.tabs.find((item) => item.id === id);
        if (!tab || tab.hidden) return state;
        const tabs = state.tabs.map((item) => (item.id === id ? { ...item, hidden: true } : item));
        return {
          tabs,
          ...settle(state.panes, state.activePaneId, state.split, state.layout, tabs),
        };
      });
    },

    returnSidebar: (view) => {
      useWorkspace.getState().forgetSidebar(view);
      panelPresentation(view).getState().setPreferred("sidebar");
      useNavigation.getState().showSidebar(view);
    },

    openPage: (kind, options) => {
      if (kind === "updates" || kind === "about") {
        useNavigation.getState().selectSettings(kind);
        kind = "settings";
      }
      const id = `page:${kind}`;
      set((state) =>
        insert(state, {
          id,
          kind,
          title: PAGE_TITLES[kind],
          hostId: null,
          pinned: false,
          preview: options?.preview ?? kind !== "welcome",
        }),
      );
    },

    openHost: (host, options) => {
      const id = `host:${host.id}`;
      set((state) =>
        insert(state, {
          id,
          kind: "host",
          title: host.name,
          hostId: host.id,
          pinned: false,
          preview: options?.preview ?? true,
        }),
      );
    },

    openTerminal: (session) => {
      set((state) =>
        insert(state, {
          id: `terminal:${session.id}`,
          kind: "terminal",
          title: session.title,
          hostId: session.hostId,
          pinned: false,
        }),
      );
    },

    openSftp: (session) => {
      set((state) =>
        insert(state, {
          id: state.tabs.some((tab) => tab.id === `sftp:${session.id}`)
            ? `sftp:${session.id}:copy:${crypto.randomUUID()}`
            : `sftp:${session.id}`,
          kind: "sftp",
          title: session.title,
          hostId: session.hostId,
          pinned: false,
        }),
      );
    },

    openFilePane: (filePane, title) => {
      const id = `files:${crypto.randomUUID()}`;
      set((state) =>
        insert(state, {
          id,
          kind: "sftp",
          title,
          pinned: false,
          filePane,
          hostId: null,
        }),
      );
      return id;
    },

    retainFilePane: (tabId, filePane, title) =>
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.id === tabId && tab.kind === "sftp" ? { ...tab, filePane, title } : tab,
        ),
      })),

    setFileSession: (tabId, sessionId, sessionIds) =>
      set((state) => {
        const tab = state.tabs.find((item) => item.id === tabId && item.kind === "sftp");
        const ids = [...new Set(sessionIds ?? (sessionId ? [sessionId] : []))];
        if (
          !tab ||
          (tab.fileSessionId === sessionId &&
            JSON.stringify(tab.fileSessionIds ?? []) === JSON.stringify(ids))
        )
          return state;
        return {
          tabs: state.tabs.map((item) =>
            item.id === tabId ? { ...item, fileSessionId: sessionId, fileSessionIds: ids } : item,
          ),
        };
      }),

    openEditor: (session, path) => {
      const id = `editor:${session.id}:${path}`;
      set((state) =>
        insert(state, {
          id,
          kind: "editor",
          title: fileName(path),
          hostId: session.hostId,
          pinned: false,
        }),
      );
      if (!useEditors.getState().entries[id]) {
        void useEditors
          .getState()
          .open(id, session.id, path, { hostId: session.hostId, address: session.address });
      }
    },

    openLocalEditor: (path) => {
      const id = `editor-local:${path}`;
      set((state) =>
        insert(state, { id, kind: "editor", title: fileName(path), hostId: null, pinned: false }),
      );
      if (!useEditors.getState().entries[id]) {
        void useEditors.getState().open(id, null, path);
      }
    },

    restoreEditorDraft: (draft) => {
      const id = `editor:recovered:${draft.id}`;
      if (useWorkspace.getState().tabs.some((tab) => tab.id === id)) return;
      restoreEditorDraft(id, draft);
      set((state) =>
        insert(state, {
          id,
          kind: "editor",
          title: fileName(draft.path),
          hostId: null,
          pinned: false,
        }),
      );
    },

    openHistory: (session) => {
      set((state) =>
        insert(state, {
          id: `history:${session.id}`,
          kind: "history",
          title: session.title,
          hostId: session.hostId,
          pinned: false,
        }),
      );
    },

    openMonitor: (session) => {
      set((state) =>
        insert(state, {
          id: `monitor:${session.id}`,
          kind: "monitor",
          title: session.title,
          hostId: session.hostId,
          pinned: false,
        }),
      );
    },

    openProcesses: (session) => {
      set((state) =>
        insert(state, {
          id: `processes:${session.id}`,
          kind: "processes",
          title: session.title,
          hostId: session.hostId,
          pinned: false,
        }),
      );
    },

    openPluginView: (pluginId, viewId, title, options) => {
      set((state) =>
        insert(state, {
          id: `plugin:${pluginId}:${viewId}`,
          kind: "pluginView",
          title,
          hostId: null,
          pinned: false,
          preview: options?.preview ?? true,
        }),
      );
    },

    openPluginDetail: (sourceId, pluginId, title, options) => {
      set((state) =>
        insert(state, {
          id: `extension:${sourceId}:${pluginId}`,
          kind: "pluginDetail",
          title,
          hostId: null,
          pinned: false,
          preview: options?.preview ?? true,
        }),
      );
    },

    closeSession: (sessionId) => {
      const editors = useEditors.getState();
      const matches = (id: string) =>
        id.startsWith("editor:")
          ? editors.entries[id]
            ? editors.entries[id]?.sessionId === sessionId
            : id.startsWith(`editor:${sessionId}:`)
          : id === `terminal:${sessionId}` ||
            id === `sftp:${sessionId}` ||
            id.startsWith(`sftp:${sessionId}:copy:`) ||
            id === `history:${sessionId}` ||
            id === `monitor:${sessionId}` ||
            id === `processes:${sessionId}`;

      editors.markDisconnected(sessionId);

      set((state) => {
        const removed = state.tabs.filter(
          (tab) =>
            matches(tab.id) && !tab.filePane && !(tab.kind === "editor" && editors.isDirty(tab.id)),
        );
        if (removed.length === 0) {
          return state;
        }
        for (const tab of removed) {
          if (tab.kind === "editor") {
            useEditors.getState().discard(tab.id);
          }
        }
        const removedIds = new Set(removed.map((tab) => tab.id));
        const tabs = state.tabs.filter((tab) => !removedIds.has(tab.id));
        const panes = state.panes.map((item) => {
          const tabIds = item.tabIds.filter((id) => !removedIds.has(id));
          const activeId =
            item.activeId && removedIds.has(item.activeId) ? (tabIds[0] ?? null) : item.activeId;
          return { ...item, tabIds, activeId };
        });
        return { tabs, ...settle(panes, state.activePaneId, state.split, state.layout, tabs) };
      });
    },

    close: (id) => {
      const closing = useWorkspace.getState().tabs.find((tab) => tab.id === id && !tab.hidden);
      const candidates = closing ? panelSessionIds(closing) : [];
      set((state) => {
        const closing = state.tabs.find((tab) => tab.id === id);
        if (!closing || closing.hidden) {
          return state;
        }
        // Closing a docked panel collapses its remembered slot. Removing its
        // record would make SidebarArea immediately render it on the left.
        if (closing.kind === "sidebar") {
          const tabs = state.tabs.map((tab) => (tab.id === id ? { ...tab, hidden: true } : tab));
          return {
            tabs,
            ...settle(state.panes, state.activePaneId, state.split, state.layout, tabs),
          };
        }
        const tabs = state.tabs.filter((tab) => tab.id !== id);
        const panes = dropTab(state.panes, id);
        return { tabs, ...settle(panes, state.activePaneId, state.split, state.layout, tabs) };
      });
      releaseClosedPanelSessions(candidates);
    },

    closeOthers: (id) => {
      const state = useWorkspace.getState();
      const origin = state.panes.find((item) => item.tabIds.includes(id));
      if (!origin) return;
      const removed = state.tabs.filter(
        (tab) => origin.tabIds.includes(tab.id) && tab.id !== id && !tab.pinned && !tab.hidden,
      );
      const candidates = removed.flatMap(panelSessionIds);
      const commit = () => {
        const removedIds = new Set(
          removed.filter((tab) => tab.kind !== "sidebar").map((tab) => tab.id),
        );
        const collapsedIds = new Set(
          removed.filter((tab) => tab.kind === "sidebar").map((tab) => tab.id),
        );
        for (const tab of removed) if (tab.kind === "editor") useEditors.getState().discard(tab.id);
        set((current) => {
          const tabs = current.tabs
            .filter((tab) => !removedIds.has(tab.id))
            .map((tab) => (collapsedIds.has(tab.id) ? { ...tab, hidden: true } : tab));
          const panes = current.panes.map((item) =>
            item.id === origin.id
              ? {
                  ...item,
                  tabIds: item.tabIds.filter((tabId) => !removedIds.has(tabId)),
                  activeId: id,
                }
              : item,
          );
          return { tabs, ...settle(panes, origin.id, current.split, current.layout, tabs) };
        });
        releaseClosedPanelSessions(candidates);
      };
      const dirty = removed.filter(
        (tab) => tab.kind === "editor" && useEditors.getState().isDirty(tab.id),
      );
      if (!dirty.length) {
        commit();
        return;
      }
      useDialogs.getState().confirm({
        title: i18n.t("editor.discardTitle"),
        body: i18n.t("editor.discardBody", { name: dirty.map((tab) => tab.title).join(", ") }),
        confirmLabel: i18n.t("editor.discard"),
        danger: true,
        onConfirm: commit,
      });
    },

    activate: (id) => {
      set((state) => {
        const target = state.panes.find((item) => item.tabIds.includes(id));
        if (!target) {
          return state;
        }
        return {
          tabs: state.tabs.map((tab) =>
            tab.id === id && tab.hidden ? { ...tab, hidden: false } : tab,
          ),
          panes: withActiveTab(state.panes, target.id, id),
          activePaneId: target.id,
          activeId: id,
        };
      });
    },

    activatePane: (paneId) => {
      set((state) => {
        const target = state.panes.find((item) => item.id === paneId);
        if (
          !target ||
          (target.tabIds.length > 0 &&
            !target.tabIds.some((id) => !state.tabs.find((tab) => tab.id === id)?.hidden))
        ) {
          return state;
        }
        return {
          activePaneId: paneId,
          activeId: target.activeId,
          ...(target.floating
            ? {
                panes: state.panes.map((item) =>
                  item.id === paneId && item.floating
                    ? { ...item, floating: { ...item.floating, order: nextPanelOrder() } }
                    : item,
                ),
              }
            : {}),
        };
      });
    },

    togglePaneLock: (paneId) =>
      set((state) => {
        const target = state.panes.find((item) => item.id === paneId);
        if (!target) return state;
        const panes = state.panes.map((item) => ({
          ...item,
          locked: item.id === paneId && !target.locked,
        }));
        return settle(panes, state.activePaneId, state.split, state.layout, state.tabs);
      }),

    keepTab: (id) =>
      set((state) =>
        state.tabs.some((tab) => tab.id === id && tab.preview)
          ? {
              tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, preview: false } : tab)),
            }
          : state,
      ),

    togglePin: (id) =>
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.id === id ? { ...tab, pinned: !tab.pinned, preview: false } : tab,
        ),
      })),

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

    hydrate: (records) => hydrateWorkspace(records, set),
    removeHost: (hostId) => {
      const id = `host:${hostId}`;
      set((state) => {
        if (!state.tabs.some((tab) => tab.id === id)) {
          return state;
        }
        const tabs = state.tabs.filter((tab) => tab.id !== id);
        const panes = dropTab(state.panes, id);
        return { tabs, ...settle(panes, state.activePaneId, state.split, state.layout, tabs) };
      });
    },

    renameTab: (tabId, title) =>
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.id === tabId && tab.title !== title ? { ...tab, title } : tab,
        ),
      })),

    renameHost: (hostId, title) =>
      set((state) => ({
        tabs: state.tabs.map((tab) => (tab.id === `host:${hostId}` ? { ...tab, title } : tab)),
      })),

    ensureWelcome: () =>
      set((state) => {
        if (state.tabs.length > 0) {
          return state;
        }
        const tab: WorkspaceTab = {
          id: "page:welcome",
          kind: "welcome",
          title: PAGE_TITLES.welcome,
          hostId: null,
          pinned: false,
        };
        return insert(state, tab);
      }),
  };
});

export function persistWorkspace(): void {
  void api.saveTabs(workspaceRecords()).catch(() => undefined);
}

export function workspaceRecords(): TabRecord[] {
  return serializeWorkspace(useWorkspace.getState());
}
