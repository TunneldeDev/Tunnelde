import { describe, expect, it, vi } from "vitest";

import { useWorkspace, workspaceRecords, visibleWorkspaceLayout } from "@/store/workspace";

import { useNavigation } from "@/store/navigation";
import { host, record, session, state } from "./workspace.testSupport";

describe("workspace tabs", () => {
  it("collapses docked sidebars without changing their saved groups, position or ratios", () => {
    state().openPage("welcome", { preview: false });
    state().splitTab("sidebar:plugins", "row", "after", "pane-1");
    const pluginPane = state().panes.find((pane) => pane.tabIds.includes("sidebar:plugins"))!;
    const initialLayout = state().layout;
    if (initialLayout.kind === "split") state().resizeSplit(initialLayout.id, 0.72);
    const layout = state().layout;
    const tabIds = pluginPane.tabIds;
    state().toggleDockedSidebar("plugins");
    expect(state().tabs.find((tab) => tab.id === "sidebar:plugins")?.hidden).toBe(true);
    expect(state().panes.find((pane) => pane.id === pluginPane.id)?.tabIds).toEqual(tabIds);
    expect(state().layout).toEqual(layout);
    expect(visibleWorkspaceLayout(state().layout, state().panes, state().tabs)).toEqual({
      kind: "pane",
      paneId: "pane-1",
    });
    expect(state().activeId).toBe("page:welcome");
    state().toggleDockedSidebar("plugins");
    expect(state().tabs.find((tab) => tab.id === "sidebar:plugins")?.hidden).toBe(false);
    expect(state().activePaneId).toBe(pluginPane.id);
    expect(state().activeId).toBe("sidebar:plugins");
    expect(visibleWorkspaceLayout(state().layout, state().panes, state().tabs)).toEqual(layout);
  });

  it("programmatic opens reveal only the requested sidebar and persist other collapsed slots", () => {
    state().openPage("welcome", { preview: false });
    state().splitTab("sidebar:plugins", "row", "after", "pane-1");
    state().splitTab("sidebar:knownHosts", "column", "after", "pane-1");
    state().toggleDockedSidebar("plugins");
    state().toggleDockedSidebar("knownHosts");
    state().openPage("knownHosts", { preview: false });
    expect(
      state()
        .tabs.filter((tab) => tab.hidden)
        .map((tab) => tab.id)
        .sort(),
    ).toEqual(["sidebar:knownHosts", "sidebar:plugins"]);
    const layout = state().layout;
    state().hydrate(workspaceRecords());
    expect(state().layout).toEqual(layout);
    expect(state().tabs.filter((tab) => tab.hidden)).toHaveLength(2);
    useNavigation.getState().showSidebar("plugins");
    state().openSidebar("plugins");
    expect(state().activeId).toBe("sidebar:plugins");
    expect(state().tabs.find((tab) => tab.id === "sidebar:plugins")?.hidden).toBe(false);
    expect(state().tabs.find((tab) => tab.id === "sidebar:knownHosts")?.hidden).toBe(true);
  });

  it("activates a docked background tab before collapsing it and preserves hidden tabs on Close others", () => {
    state().openSidebar("plugins");
    state().openPage("welcome", { preview: false });
    state().toggleDockedSidebar("plugins");
    expect(state().activeId).toBe("sidebar:plugins");
    expect(state().tabs.find((tab) => tab.id === "sidebar:plugins")?.hidden).not.toBe(true);
    state().toggleDockedSidebar("plugins");
    state().openPage("knownHosts", { preview: false });
    state().closeOthers("page:knownHosts");
    expect(state().tabs.map((tab) => tab.id)).toEqual(["sidebar:plugins", "page:knownHosts"]);
    expect(state().tabs[0]?.hidden).toBe(true);
    state().activate("sidebar:plugins");
    expect(state().tabs[0]?.hidden).toBe(false);
  });

  it("keeps exactly one default group and sends ordinary new pages there without moving existing tabs", () => {
    state().openPage("welcome", { preview: false });
    state().openPage("settings", { preview: false });
    state().splitTab("page:settings", "row");
    const second = state().activePaneId;
    state().togglePaneLock("pane-1");
    state().openPage("knownHosts", { preview: false });
    expect(state().activePaneId).toBe("pane-1");
    state().openPage("settings", { preview: false });
    expect(state().activePaneId).toBe(second);
    expect(state().panes.find((pane) => pane.id === second)?.tabIds).toEqual(["page:settings"]);
    state().togglePaneLock(second);
    expect(
      state()
        .panes.filter((pane) => pane.locked)
        .map((pane) => pane.id),
    ).toEqual([second]);
    state().togglePaneLock(second);
    expect(state().panes.some((pane) => pane.locked)).toBe(false);
  });

  it("keeps an empty locked default group through close, persistence and welcome recovery", () => {
    state().openPage("welcome", { preview: false });
    state().openPage("settings", { preview: false });
    state().splitTab("page:settings", "row");
    state().togglePaneLock("pane-1");
    state().close("page:welcome");
    expect(state().panes.find((pane) => pane.id === "pane-1")).toMatchObject({
      locked: true,
      tabIds: [],
      activeId: null,
    });
    const layout = state().layout;
    state().hydrate(workspaceRecords());
    expect(state().layout).toEqual(layout);
    expect(state().panes.find((pane) => pane.id === "pane-1")?.locked).toBe(true);
    state().close("page:settings");
    state().ensureWelcome();
    expect(state().activePaneId).toBe("pane-1");
    expect(state().panes[0]?.tabIds).toEqual(["page:welcome"]);
    expect(state().panes[0]?.locked).toBe(true);
  });

  it("restores an entirely empty locked group without exposing its metadata as a tab", () => {
    state().openPage("welcome", { preview: false });
    state().openPage("settings", { preview: false });
    state().splitTab("page:settings", "row");
    const lockedPane = state().activePaneId;
    state().togglePaneLock(lockedPane);
    state().close("page:welcome");
    state().close("page:settings");
    const panes = state().panes;
    const layout = state().layout;
    const records = workspaceRecords();
    expect(state().tabs).toEqual([]);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      id: "workspace:layout",
      kind: "welcome",
      title: "Tunnelde",
    });
    expect(records[0]?.state).toBeTruthy();
    state().hydrate([]);
    state().hydrate(records);
    expect(state().tabs).toEqual([]);
    expect(state().panes).toEqual(panes);
    expect(state().layout).toEqual(layout);
    expect(workspaceRecords()).toEqual(records);
    state().ensureWelcome();
    expect(state().activePaneId).toBe(lockedPane);
    expect(state().panes).toEqual([
      { id: lockedPane, locked: true, tabIds: ["page:welcome"], activeId: "page:welcome" },
    ]);
    expect(state().tabs.map((tab) => tab.id)).toEqual(["page:welcome"]);
    expect(workspaceRecords().map((record) => record.id)).toEqual(["page:welcome"]);
  });

  it("keeps an unlocked empty workspace free of metadata records", () => {
    expect(workspaceRecords()).toEqual([]);
    state().openPage("welcome", { preview: false });
    state().togglePaneLock("pane-1");
    state().close("page:welcome");
    state().togglePaneLock("pane-1");
    expect(workspaceRecords()).toEqual([]);
  });

  it("never displays a reserved layout record when its metadata is invalid", () => {
    state().hydrate([{ ...record("workspace:layout", "welcome"), state: "invalid" }]);
    expect(state().tabs).toEqual([]);
    state().ensureWelcome();
    expect(state().tabs.map((tab) => tab.id)).toEqual(["page:welcome"]);
  });

  it("closing a locked group keeps its tabs while removing the closed default destination", () => {
    state().openPage("welcome", { preview: false });
    state().openPage("settings", { preview: false });
    state().splitTab("page:settings", "row");
    state().togglePaneLock("pane-1");
    state().closePane("pane-1");
    expect(state().panes).toHaveLength(1);
    expect(state().tabs).toHaveLength(2);
    expect(state().panes.some((pane) => pane.locked)).toBe(false);
    state().openPage("knownHosts", { preview: false });
    expect(state().panes[0]?.tabIds).toContain("page:knownHosts");
  });

  it("opens ordinary content in a collapsed default group while keeping its sidebar collapsed", () => {
    state().openPage("welcome", { preview: false });
    state().splitTab("sidebar:plugins", "row", "after", "pane-1");
    const defaultPane = state().activePaneId;
    state().togglePaneLock(defaultPane);
    const layout = state().layout;
    state().toggleDockedSidebar("plugins");
    state().openPage("settings", { preview: false });
    expect(state().activePaneId).toBe(defaultPane);
    expect(state().activeId).toBe("page:settings");
    expect(state().tabs.find((tab) => tab.id === "sidebar:plugins")?.hidden).toBe(true);
    expect(state().panes.find((pane) => pane.id === defaultPane)?.tabIds).toEqual([
      "sidebar:plugins",
      "page:settings",
    ]);
    expect(visibleWorkspaceLayout(state().layout, state().panes, state().tabs)).toEqual(layout);
    state().closeOthers("page:settings");
    expect(state().tabs.find((tab) => tab.id === "sidebar:plugins")?.hidden).toBe(true);
    state().openSidebar("plugins");
    expect(state().activePaneId).toBe(defaultPane);
    expect(state().activeId).toBe("sidebar:plugins");
    state().toggleDockedSidebar("plugins");
    expect(state().activeId).toBe("page:settings");
  });

  it.each(["before", "after"] as const)(
    "preserves sidebar width when docking %s a workspace that expands after its sidebar closes",
    (position) => {
      state().openPage("welcome", { preview: false });
      const workspace = document.createElement("div");
      workspace.className = "workspace";
      const sidebar = document.createElement("div");
      sidebar.className = "sidebar-view";
      const panel = document.createElement("div");
      panel.dataset.sidebarPanel = "hosts";
      sidebar.append(panel);
      document.body.append(workspace, sidebar);
      vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue({
        width: 740,
        height: 700,
      } as DOMRect);
      vi.spyOn(sidebar, "getBoundingClientRect").mockReturnValue({
        width: 260,
        height: 700,
      } as DOMRect);
      try {
        state().splitTab("sidebar:hosts", "row", position, "root");
        const layout = state().layout;
        expect(layout.kind).toBe("split");
        if (layout.kind === "split")
          expect((position === "before" ? layout.ratio : 1 - layout.ratio) * 996).toBeCloseTo(260);
      } finally {
        workspace.remove();
        sidebar.remove();
      }
    },
  );

  it.each(["row", "column"] as const)(
    "preserves a docked panel's %s size when moving it beside the surviving group",
    (direction) => {
      state().openPage("welcome", { preview: false });
      state().splitTab("sidebar:plugins", direction, "after", "pane-1");
      const workspace = document.createElement("div");
      workspace.className = "workspace";
      const source = document.createElement("section");
      source.className = "pane";
      const panel = document.createElement("div");
      panel.dataset.sidebarPanel = "plugins";
      source.append(panel);
      workspace.append(source);
      document.body.append(workspace);
      vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue({
        width: 1000,
        height: 700,
      } as DOMRect);
      vi.spyOn(source, "getBoundingClientRect").mockReturnValue({
        width: 260,
        height: 210,
      } as DOMRect);
      try {
        state().splitTab("sidebar:plugins", direction, "after", "pane-1");
        const layout = state().layout;
        expect(layout.kind).toBe("split");
        if (layout.kind === "split")
          expect((1 - layout.ratio) * (direction === "row" ? 996 : 696)).toBeCloseTo(
            direction === "row" ? 260 : 210,
          );
      } finally {
        workspace.remove();
      }
    },
  );

  it("materializes a sidebar only after a valid drop, and opens each view once", () => {
    state().openPage("welcome", { preview: false });
    state().moveTab("sidebar:plugins", "missing-pane");
    expect(state().tabs.map((tab) => tab.id)).toEqual(["page:welcome"]);
    state().moveTab("sidebar:plugins", "pane-1", "page:welcome");
    state().openSidebar("plugins");
    expect(state().panes[0]?.tabIds).toEqual(["sidebar:plugins", "page:welcome"]);
    expect(state().tabs.filter((tab) => tab.kind === "sidebar")).toHaveLength(1);
    expect(state().activeId).toBe("sidebar:plugins");
    expect(useNavigation.getState().visitedSidebars).toContain("plugins");
  });

  it.each(["sftp", "terminal", "monitor", "processes", "pluginView"] as const)(
    "preserves the width of a sole %s tab when moving its group to the opposite edge",
    (kind) => {
      state().openPage("welcome", { preview: false });
      state().openPage("settings", { preview: false });
      state().splitTab("page:settings", "row");
      const movingPane = state().activePaneId;
      useWorkspace.setState({
        tabs: state().tabs.map((tab) =>
          tab.id === "page:settings" ? { ...tab, kind, title: "Narrow panel" } : tab,
        ),
      });
      const workspace = document.createElement("main");
      workspace.className = "workspace";
      const source = document.createElement("section");
      source.dataset.paneId = movingPane;
      workspace.append(source);
      document.body.append(workspace);
      vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue({
        width: 1000,
        height: 700,
      } as DOMRect);
      vi.spyOn(source, "getBoundingClientRect").mockReturnValue({
        width: 260,
        height: 210,
      } as DOMRect);
      try {
        state().splitTab("page:settings", "row", "before", "pane-1");
        const layout = state().layout;
        expect(layout.kind).toBe("split");
        if (layout.kind === "split") expect(layout.ratio * 996).toBeCloseTo(260);
        expect(state().panes.some((pane) => pane.id === movingPane)).toBe(false);
        expect(state().tabs).toHaveLength(2);
      } finally {
        workspace.remove();
      }
    },
  );

  it("uses equal halves for an ordinary split of tabs from the same group", () => {
    state().openPage("welcome", { preview: false });
    state().openPage("settings", { preview: false });
    const source = document.createElement("section");
    source.dataset.paneId = "pane-1";
    document.body.append(source);
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue({
      width: 1000,
      height: 700,
    } as DOMRect);
    try {
      state().splitTab("page:settings", "row");
      expect(state().layout).toMatchObject({ kind: "split", ratio: 0.5 });
    } finally {
      source.remove();
    }
  });

  it("saves and restores sidebar panels in nested splits without accepting arbitrary sidebar ids", () => {
    state().openPage("welcome", { preview: false });
    state().splitTab("sidebar:hosts", "row", "before", "pane-1");
    state().splitTab("sidebar:plugins", "column", "after", "pane-1");
    const layout = state().layout;
    const panes = state().panes;
    const records = workspaceRecords();
    records.push(record("sidebar:unknown", "sidebar"));
    state().hydrate(records);
    expect(state().layout).toEqual(layout);
    expect(state().panes).toEqual(panes);
    expect(
      state()
        .tabs.filter((tab) => tab.kind === "sidebar")
        .map((tab) => tab.id)
        .sort(),
    ).toEqual(["sidebar:hosts", "sidebar:plugins"]);
  });

  it("focuses docked lists through activity navigation without changing the visible side view", () => {
    state().openSidebar("plugins");
    state().openPage("welcome", { preview: false });
    useNavigation.getState().showSidebar("knownHosts");
    useNavigation.getState().selectSidebar("plugins");
    expect(state().activeId).toBe("sidebar:plugins");
    expect(useNavigation.getState().activeSidebar).toBe("knownHosts");
    expect(useNavigation.getState().sidebarVisible).toBe(true);
    expect(state().tabs.filter((tab) => tab.kind === "sidebar")).toHaveLength(1);
  });

  it("closes a docked sidebar without reopening it on the left and remembers its layout", () => {
    state().openPage("welcome", { preview: false });
    state().splitTab("sidebar:knownHosts", "column", "after", "pane-1");
    const layout = state().layout;
    const owner = state().activePaneId;
    const navigation = useNavigation.getState();
    state().close("sidebar:knownHosts");
    expect(state().tabs.find((tab) => tab.id === "sidebar:knownHosts")?.hidden).toBe(true);
    expect(useNavigation.getState()).toBe(navigation);
    expect(state().layout).toEqual(layout);
    expect(visibleWorkspaceLayout(state().layout, state().panes, state().tabs)).toEqual({
      kind: "pane",
      paneId: "pane-1",
    });
    state().close("sidebar:knownHosts");
    expect(state().tabs.find((tab) => tab.id === "sidebar:knownHosts")?.hidden).toBe(true);
    useNavigation.getState().showSidebar("knownHosts");
    expect(state().activePaneId).toBe(owner);
    expect(state().tabs.find((tab) => tab.id === "sidebar:knownHosts")?.hidden).toBe(false);
    expect(state().layout).toEqual(layout);
  });

  it("returns a panel to the left only when explicitly requested", () => {
    state().openPage("welcome", { preview: false });
    state().splitTab("sidebar:knownHosts", "column", "after", "pane-1");
    state().close("sidebar:knownHosts");
    state().returnSidebar("knownHosts");
    expect(state().tabs.map((tab) => tab.id)).toEqual(["page:welcome"]);
    expect(state().panes).toHaveLength(1);
    expect(useNavigation.getState()).toMatchObject({
      activeSidebar: "knownHosts",
      sidebarVisible: true,
    });
  });

  it("keeps built-in and plugin panels closed across persistence and bulk closes", () => {
    for (const view of [
      "hosts",
      "plugins",
      "forwarding",
      "output",
      "plugin:assistant:chat",
    ] as const) {
      state().openSidebar(view);
      state().close(`sidebar:${view}`);
      expect(state().tabs.find((tab) => tab.id === `sidebar:${view}`)?.hidden).toBe(true);
    }
    state().openPage("welcome", { preview: false });
    state().hydrate(workspaceRecords());
    expect(
      state()
        .tabs.filter((tab) => tab.kind === "sidebar")
        .every((tab) => tab.hidden),
    ).toBe(true);
    useNavigation.getState().showSidebar("hosts");
    state().closeOthers("page:welcome");
    expect(state().tabs.find((tab) => tab.id === "sidebar:hosts")?.hidden).toBe(true);
    expect(state().tabs.filter((tab) => tab.kind === "sidebar")).toHaveLength(5);
    useNavigation.getState().showSidebar("hosts");
    expect(state().tabs.find((tab) => tab.id === "sidebar:hosts")?.hidden).toBe(false);
  });

  it("can expose an undocked sidebar with the global sidebar toggle after docking the active one", () => {
    state().openSidebar("hosts");
    useNavigation.getState().toggleSidebar();
    expect(useNavigation.getState()).toMatchObject({
      activeSidebar: "knownHosts",
      sidebarVisible: true,
    });
  });

  it("opens a page once", () => {
    useWorkspace.getState().openPage("settings", { preview: false });
    useWorkspace.getState().openPage("settings", { preview: false });
    const { tabs, activeId } = useWorkspace.getState();
    expect(tabs).toHaveLength(1);
    expect(activeId).toBe("page:settings");
  });

  it("opens host tabs and renames them in place", () => {
    useWorkspace.getState().openHost(host("a", "Alpha"));
    useWorkspace.getState().openHost(host("a", "Alpha 2"));
    const { tabs } = useWorkspace.getState();
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.title).toBe("Alpha 2");
  });

  it("activates the neighbouring tab when closing", () => {
    useWorkspace.getState().openPage("welcome", { preview: false });
    useWorkspace.getState().openPage("settings", { preview: false });
    useWorkspace.getState().close("page:settings");
    expect(useWorkspace.getState().activeId).toBe("page:welcome");
  });

  it("reorders tabs inside the active pane", () => {
    useWorkspace.getState().openPage("welcome", { preview: false });
    useWorkspace.getState().openPage("settings", { preview: false });
    useWorkspace.getState().reorder(0, 1);
    const state = useWorkspace.getState();
    const kinds = (state.panes[0]?.tabIds ?? []).map(
      (id) => state.tabs.find((tab) => tab.id === id)?.kind,
    );
    expect(kinds).toEqual(["settings", "welcome"]);
  });

  it("splits a tab into a second pane", () => {
    useWorkspace.getState().openPage("welcome", { preview: false });
    useWorkspace.getState().openPage("settings", { preview: false });
    useWorkspace.getState().splitTab("page:settings", "row");

    const state = useWorkspace.getState();
    expect(state.panes).toHaveLength(2);
    expect(state.split).toBe("row");
    expect(state.panes[1]?.tabIds).toEqual(["page:settings"]);
    expect(state.activeId).toBe("page:settings");
  });

  it("moves a tab between panes", () => {
    useWorkspace.getState().openPage("welcome", { preview: false });
    useWorkspace.getState().openPage("settings", { preview: false });
    useWorkspace.getState().splitTab("page:settings", "row");
    useWorkspace.getState().moveTab("page:welcome", state().panes[1]?.id ?? "");

    const next = useWorkspace.getState();
    expect(next.panes).toHaveLength(1);
    expect(next.panes[0]?.tabIds).toEqual(["page:settings", "page:welcome"]);
    expect(next.split).toBeNull();
  });

  it("collapses a pane when its last tab closes", () => {
    useWorkspace.getState().openPage("welcome", { preview: false });
    useWorkspace.getState().openPage("settings", { preview: false });
    useWorkspace.getState().splitTab("page:settings", "column");
    useWorkspace.getState().close("page:settings");

    const state = useWorkspace.getState();
    expect(state.panes).toHaveLength(1);
    expect(state.split).toBeNull();
  });

  it("merges panes when one is closed", () => {
    useWorkspace.getState().openPage("welcome", { preview: false });
    useWorkspace.getState().openPage("settings", { preview: false });
    useWorkspace.getState().splitTab("page:settings", "row");
    useWorkspace.getState().closePane(state().panes[0]?.id ?? "");

    const next = useWorkspace.getState();
    expect(next.panes).toHaveLength(1);
    expect(next.panes[0]?.tabIds).toContain("page:settings");
    expect(next.panes[0]?.tabIds).toContain("page:welcome");
  });

  it("collapses panels in a closed mixed pane while preserving its pages and saved panel slots", () => {
    state().openPage("welcome", { preview: false });
    state().splitTab("sidebar:output", "column", "after", "root");
    const owner = state().activePaneId;
    state().openSidebar("tasks");
    state().openPage("settings");
    const layout = state().layout;
    state().closePane(owner);
    expect(state().tabs.find((tab) => tab.id === "page:settings")).toMatchObject({
      preview: false,
    });
    expect(state().panes.find((pane) => pane.id === "pane-1")?.tabIds).toContain("page:settings");
    expect(state().panes.find((pane) => pane.id === owner)?.tabIds).toEqual([
      "sidebar:output",
      "sidebar:tasks",
    ]);
    for (const view of ["output", "tasks"])
      expect(state().tabs.find((tab) => tab.id === `sidebar:${view}`)?.hidden).toBe(true);
    expect(state().layout).toEqual(layout);
    state().hydrate(workspaceRecords());
    expect(state().layout).toEqual(layout);
    useNavigation.getState().showOutput();
    expect(state().activePaneId).toBe(owner);
    expect(state().tabs.find((tab) => tab.id === "sidebar:output")?.hidden).toBe(false);
    expect(state().tabs.find((tab) => tab.id === "sidebar:tasks")?.hidden).toBe(true);
  });

  it("keeps existing hidden panels in place when closing a different pane", () => {
    state().openPage("welcome", { preview: false });
    state().splitTab("sidebar:output", "row", "after", "root");
    const outputPane = state().activePaneId;
    state().close("sidebar:output");
    state().openPage("settings", { preview: false });
    state().splitTab("page:settings", "row", "after", "root");
    state().closePane(state().activePaneId);
    expect(state().panes.find((pane) => pane.id === outputPane)?.tabIds).toEqual([
      "sidebar:output",
    ]);
    expect(state().tabs.find((tab) => tab.id === "sidebar:output")?.hidden).toBe(true);
    expect(state().panes.find((pane) => pane.id === "pane-1")?.tabIds).toContain("page:settings");
  });

  it("drops unsupported kinds when hydrating", () => {
    useWorkspace
      .getState()
      .hydrate([
        record("page:welcome", "welcome"),
        record("host:a", "host", "a"),
        record("host:missing", "host"),
        record("terminal:1", "terminal"),
      ]);
    expect(useWorkspace.getState().tabs.map((tab) => tab.id)).toEqual(["page:welcome", "host:a"]);
  });

  it("restores a detached local file panel and its placement without restoring SSH sessions", () => {
    state().openSftp(session("s1", "Alpha"));
    state().retainFilePane(
      "sftp:s1",
      { source: { kind: "local" }, path: "C:\\work\\项目", ownerSessionId: "s1" },
      "This computer",
    );
    state().openPage("settings");
    state().splitTab("sftp:s1", "row", "after");
    const records = workspaceRecords();
    state().hydrate(records);
    const tab = state().tabs.find((item) => item.id === "sftp:s1");
    expect(tab?.filePane).toEqual({
      source: { kind: "local" },
      path: "C:\\work\\项目",
      ownerSessionId: "restored",
    });
    expect(state().panes).toHaveLength(2);
    expect(state().panes.find((pane) => pane.tabIds.includes("sftp:s1"))).toBeTruthy();
  });

  it("rejects malformed or relative local file pane paths in a snapshot", () => {
    const metadata = JSON.stringify({ version: 1, localFilePanes: { "files:bad": "../relative" } });
    state().hydrate([{ ...record("files:bad", "sftp"), state: metadata }]);
    expect(state().tabs).toEqual([]);
  });

  it("restores remote file panels as disconnected targets without persisting session IDs", () => {
    const id = state().openFilePane(
      {
        source: { kind: "remote", sessionId: "old-secret-session" },
        path: "/srv/project",
        ownerSessionId: "old-secret-session",
        remoteIdentity: { hostId: "a", address: "root@example.com:22" },
      },
      "Alpha",
    );
    state().openPage("settings");
    state().splitTab(id, "row");
    const records = workspaceRecords();
    expect(records[0]?.state).not.toContain("old-secret-session");
    state().hydrate(records);
    expect(state().tabs.find((tab) => tab.id === id)?.filePane).toEqual({
      source: { kind: "remote", sessionId: "" },
      path: "/srv/project",
      ownerSessionId: "",
      offline: true,
      remoteIdentity: { hostId: "a", address: "root@example.com:22" },
    });
    expect(state().panes).toHaveLength(2);
  });

  it("rejects malformed remote restoration metadata", () => {
    const metadata = JSON.stringify({
      version: 1,
      remoteFilePanes: { "files:bad": { hostId: "a", address: "host", path: "relative" } },
    });
    state().hydrate([{ ...record("files:bad", "sftp"), state: metadata }]);
    expect(state().tabs).toEqual([]);
  });

  it("opens one tab per SSH session", () => {
    useWorkspace.getState().openTerminal(session("s1", "Alpha"));
    useWorkspace.getState().openTerminal(session("s1", "Alpha"));
    expect(useWorkspace.getState().tabs).toHaveLength(1);
    expect(useWorkspace.getState().activeId).toBe("terminal:s1");
  });

  it("closes editor tabs together with their session", () => {
    useWorkspace.setState({
      tabs: [
        { id: "editor:s1:/home/a.txt", kind: "editor", title: "a.txt", hostId: "a", pinned: false },
        { id: "page:welcome", kind: "welcome", title: "welcome", hostId: null, pinned: false },
      ],
      activeId: "editor:s1:/home/a.txt",
    });
    useWorkspace.getState().closeSession("s1");
    expect(useWorkspace.getState().tabs.map((tab) => tab.id)).toEqual(["page:welcome"]);
  });

  it("opens independent files tabs for one session and drops both on close", () => {
    useWorkspace.getState().openSftp(session("s1", "Alpha"));
    useWorkspace.getState().openSftp(session("s1", "Alpha"));
    expect(useWorkspace.getState().tabs).toHaveLength(2);
    expect(useWorkspace.getState().activeId).toMatch(/^sftp:s1:copy:/);
    useWorkspace.getState().closeSession("s1");
    expect(useWorkspace.getState().tabs).toHaveLength(0);
  });

  it("keeps a detached local file panel when its original SSH session closes", () => {
    useWorkspace.getState().openSftp(session("s1", "Alpha"));
    useWorkspace.getState().retainFilePane(
      "sftp:s1",
      {
        source: { kind: "local" },
        path: "C:\\work",
        ownerSessionId: "s1",
      },
      "This computer",
    );
    useWorkspace.getState().closeSession("s1");
    expect(useWorkspace.getState().tabs[0]?.filePane?.source).toEqual({ kind: "local" });
  });

  it("closes the tab when its session goes away", () => {
    useWorkspace.getState().openTerminal(session("s1", "Alpha"));
    useWorkspace.getState().openPage("welcome", { preview: false });
    useWorkspace.getState().closeSession("s1");
    expect(useWorkspace.getState().tabs.map((tab) => tab.kind)).toEqual(["welcome"]);
  });

  it("ensures a welcome tab only when empty", () => {
    useWorkspace.getState().ensureWelcome();
    useWorkspace.getState().ensureWelcome();
    expect(useWorkspace.getState().tabs).toHaveLength(1);
  });
});
