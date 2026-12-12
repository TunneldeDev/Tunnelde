import { useEditorWindowRegistrations } from "@/features/editor/runtime/editorWindowRegistration";
import { useEditors } from "@/store/editors";
import { useDialogs } from "@/store/ui/dialogs";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@/lib/api/ipc", () => ({ api: {} }));
import {
  createMainPanelPresentation,
  revealReturnedWorkspaceTabs,
} from "@/lib/panels/presentation/mainPresentation";
import { useWorkspace } from "@/store/workspace";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import {
  forgetDetachedWorkspaceTab,
  rememberDetachedWorkspaceTab,
} from "@/lib/panels/presentation/detachedWorkspaceTabs";
afterEach(() => {
  usePanelWindows.setState({ available: false });
});
it.each(["terminal", "sftp"] as const)(
  "publishes staged %s workspace presentation before main acquires ownership",
  (kind) => {
    const id = `${kind}:qa`;
    useWorkspace.setState({
      tabs: [{ id, kind, title: "QA", hostId: null, pinned: false }],
      panes: [{ id: "pane", tabIds: [id], activeId: id }],
    });
    usePanelWindows.setState({
      available: true,
      snapshot: {
        windows: [],
        panels: [{ panelId: id, windowId: "target", generation: 2 }],
        transfers: [],
      },
    });
    const host = createMainPanelPresentation();
    expect(host.read().find((row) => row.id === id)).toBeUndefined();
    expect(host.readStaged(id)).toMatchObject({
      id,
      windowId: "main",
      available: true,
      presentation: "workspace",
      presentations: ["workspace", "floating"],
    });
    expect(() => host.reveal(id)).toThrow("panel.window.staleOwner");
    usePanelWindows.setState({
      snapshot: {
        windows: [],
        panels: [{ panelId: id, windowId: "main", generation: 3 }],
        transfers: [],
      },
    });
    expect(host.read().find((row) => row.id === id)?.available).toBe(true);
    host.set(id, "floating");
    expect(useWorkspace.getState().panes.find((p) => p.tabIds.includes(id))?.floating).toBeTruthy();
    host.set(id, "workspace");
    expect(useWorkspace.getState().panes.find((p) => p.tabIds.includes(id))?.floating).toBeFalsy();
  },
);

it("maps an editor's opaque native ID back to its workspace tab and retains pending discard consent", () => {
  const tabId = "editor-local:/C:/long/file.txt",
    panelId = "editor-view:00000000-0000-4000-8000-000000000002";
  useEditorWindowRegistrations.setState({ entries: new Map([[tabId, panelId]]) });
  useWorkspace.setState({
    tabs: [{ id: tabId, kind: "editor", title: "file.txt", hostId: null, pinned: false }],
    panes: [{ id: "editor-pane", tabIds: [tabId], activeId: tabId }],
  });
  useEditors.setState({
    entries: {
      [tabId]: {
        tabId,
        sessionId: null,
        path: "/C:/long/file.txt",
        name: "file.txt",
        content: "draft",
        baseline: "original",
        loading: false,
        saving: false,
        error: null,
      },
    },
  });
  usePanelWindows.setState({
    available: true,
    snapshot: {
      windows: [],
      transfers: [],
      panels: [{ panelId, windowId: "main", generation: 8 }],
    },
  });
  const host = createMainPanelPresentation();
  expect(host.read().find((row) => row.id === panelId)?.visible).toBe(true);
  host.set(panelId, "floating");
  expect(
    useWorkspace.getState().panes.find((p) => p.tabIds.includes(tabId))?.floating,
  ).toBeTruthy();
  host.set(panelId, "workspace");
  host.close(panelId);
  expect(useWorkspace.getState().tabs.some((t) => t.id === tabId)).toBe(true);
  expect(host.read().find((row) => row.id === panelId)).toMatchObject({
    visible: true,
    available: true,
  });
  useDialogs.getState().close();
  expect(host.read().find((row) => row.id === panelId)?.visible).toBe(true);
  useEditors.getState().discard(tabId);
});

it("restores only hidden workspace tabs whose exact live owner returned to main", () => {
  const settings = {
    id: "page:settings",
    kind: "settings" as const,
    title: "Settings",
    hostId: null,
    pinned: false,
    hidden: true,
  };
  const sidebar = {
    id: "sidebar:hosts",
    kind: "sidebar" as const,
    title: "Hosts",
    hostId: null,
    pinned: false,
    hidden: true,
  };
  useWorkspace.setState({
    tabs: [settings, sidebar],
    panes: [{ id: "pane", tabIds: [settings.id, sidebar.id], activeId: sidebar.id }],
    activePaneId: "pane",
    activeId: sidebar.id,
    layout: { kind: "pane", paneId: "pane" },
  });
  forgetDetachedWorkspaceTab("page:settings");
  rememberDetachedWorkspaceTab("page:settings", "page:settings", 1);
  revealReturnedWorkspaceTabs({
    windows: [],
    transfers: [],
    panels: [
      { panelId: "page:settings", windowId: "main", generation: 2 },
      { panelId: "hosts", windowId: "main", generation: 1 },
    ],
  });
  expect(useWorkspace.getState().tabs.find((tab) => tab.id === settings.id)?.hidden).toBeFalsy();
  expect(useWorkspace.getState().tabs.find((tab) => tab.id === sidebar.id)?.hidden).toBe(true);

  useWorkspace.setState((state) => ({
    tabs: state.tabs.map((tab) => (tab.id === settings.id ? { ...tab, hidden: true } : tab)),
  }));
  revealReturnedWorkspaceTabs({
    windows: [],
    transfers: [],
    panels: [{ panelId: "page:settings", windowId: "satellite", generation: 1 }],
  });
  expect(useWorkspace.getState().tabs.find((tab) => tab.id === settings.id)?.hidden).toBe(true);
});
