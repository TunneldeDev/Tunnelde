import { createSettingsEditorEntry, SETTINGS_EDITOR_ID } from "@/store/editors/settingsDocument";
import {
  panelSessionIds,
  releaseClosedPanelSessions,
} from "@/lib/session/workspace/panelLifecycle";
import { create } from "zustand";
import { nextPanelOrder, panelPresentation } from "./panelPresentation";

import { fileName, restoreEditorDraft, useEditors } from "@/store/editors";

export type { SplitDirection } from "@/lib/layout/types";

import i18n from "@/i18n/i18n";
import { sidebarTabId } from "@/lib/session/workspace/sidebarDock";
import { useDialogs } from "@/store/ui/dialogs";
import { useNavigation } from "@/store/workspace/navigation";
import { hydrateWorkspace } from "./hydrate";
import { insert, materializeSidebar } from "./insert";
import { dropTab, pane, settle, withActiveTab } from "./layout";
import { FIRST_PANE, PAGE_TITLES, type WorkspaceStore, type WorkspaceTab } from "./model";
import { remoteDesktopTab, closeRemoteDesktop } from "./remoteDesktop";
import { vncTab } from "./vnc";
export { persistWorkspace, workspaceRecords } from "./persistence";

export {
  dropTab,
  insertAt,
  linearLayout,
  mapLayout,
  pane,
  paneSizeInLayout,
  pruneLayout,
  readLayout,
  restoreFocusAfterMove,
  settle,
  visibleWorkspaceLayout,
  withActiveTab,
} from "./layout";
export { FIRST_PANE, PAGE_TITLES, SUPPORTED_KINDS } from "./model";
export type {
  FilePaneOptions,
  OpenTabOptions,
  PageKind,
  PanePosition,
  WorkspaceLayout,
  WorkspacePane,
  WorkspaceStore,
  WorkspaceTab,
} from "./model";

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

    openTerminal: (session, options) => {
      set((state) =>
        insert(
          state,
          {
            id: `terminal:${session.id}`,
            kind: "terminal",
            title: session.title,
            hostId: session.hostId,
            pinned: false,
          },
          options,
        ),
      );
    },

    openRemoteDesktop: (target, fromHostId) =>
      set((state) =>
        insert(state, remoteDesktopTab(target), { replaceHostPreview: true, fromHostId }),
      ),
    openVncDesktop: (target, fromHostId) =>
      set((state) => insert(state, vncTab(target), { replaceHostPreview: true, fromHostId })),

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

    openSettingsEditor: () => {
      if (!useEditors.getState().entries[SETTINGS_EDITOR_ID]) {
        useEditors.setState((state) => ({
          entries: { ...state.entries, [SETTINGS_EDITOR_ID]: createSettingsEditorEntry() },
        }));
      }
      set((state) =>
        insert(state, {
          id: SETTINGS_EDITOR_ID,
          kind: "editor",
          title: "settings.json",
          hostId: null,
          pinned: false,
          hidden: false,
        }),
      );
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
      const id =
        draft.source.kind === "settings" ? SETTINGS_EDITOR_ID : `editor:recovered:${draft.id}`;
      const existing = useEditors.getState().entries[id];
      if (draft.source.kind === "settings" && existing?.documentId !== draft.id) {
        if (useEditors.getState().isDirty(id)) throw new Error("editor.recoveryIncomplete");
        useEditors.getState().discard(id);
      } else if (useWorkspace.getState().tabs.some((tab) => tab.id === id)) return;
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
        closeRemoteDesktop(closing);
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
        removed.forEach(closeRemoteDesktop);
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

    ...layoutActions(set),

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

import { layoutActions } from "./layoutActions";
