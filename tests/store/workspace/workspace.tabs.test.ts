import { describe, expect, it, vi } from "vitest";

import { useWorkspace, visibleWorkspaceLayout, workspaceRecords } from "@/store/workspace";

import { useNavigation } from "@/store/workspace/navigation";

import { record, state } from "./workspace.testSupport";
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
});
