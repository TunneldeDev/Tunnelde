import { describe, expect, it } from "vitest";

import { useWorkspace, workspaceRecords } from "@/store/workspace";

import { useNavigation } from "@/store/workspace/navigation";

import { host, record, session, state } from "./workspace.testSupport";
describe("workspace tabs", () => {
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
