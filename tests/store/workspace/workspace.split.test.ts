import { describe, expect, it, vi } from "vitest";

import { useWorkspace, workspaceRecords } from "@/store/workspace";
import { useEditors } from "@/store/editors";
import { useDialogs } from "@/store/ui/dialogs";
import { useNavigation } from "@/store/workspace/navigation";
import { session, state } from "./workspace.testSupport";

describe("split placement", () => {
  it("puts the dropped tab before the remaining ones", () => {
    useWorkspace.getState().openTerminal(session("s1", "Alpha"));
    useWorkspace.getState().openSftp(session("s1", "Alpha"));
    useWorkspace.getState().splitTab("sftp:s1", "row", "before");
    const panes = useWorkspace.getState().panes;
    expect(panes).toHaveLength(2);
    expect(panes[0]?.tabIds).toEqual(["sftp:s1"]);
    expect(panes[1]?.tabIds).toEqual(["terminal:s1"]);
    expect(useWorkspace.getState().split).toBe("row");
  });

  it("does not destroy another pane when splitting a sole tab", () => {
    useWorkspace.getState().openTerminal(session("s2", "Beta"));
    useWorkspace.getState().openSftp(session("s2", "Beta"));
    useWorkspace.getState().splitTab("sftp:s2", "row");
    useWorkspace.getState().splitTab("terminal:s2", "column", "before");
    const panes = useWorkspace.getState().panes;
    expect(panes).toHaveLength(2);
    expect(panes.flatMap((item) => item.tabIds).sort()).toEqual(["sftp:s2", "terminal:s2"]);
    expect(useWorkspace.getState().split).toBe("row");
  });

  it("nests another split inside a specific group", () => {
    state().openPage("welcome", { preview: false });
    state().openPage("settings", { preview: false });
    state().openPage("knownHosts", { preview: false });
    state().splitTab("page:settings", "row");
    const first = state().panes[0]!;
    state().splitTab("page:knownHosts", "column", "before", first.id);
    expect(state().panes).toHaveLength(3);
    const layout = state().layout;
    expect(layout.kind).toBe("split");
    if (layout.kind !== "split") return;
    expect(layout.direction).toBe("row");
    expect(layout.first.kind).toBe("split");
    if (layout.first.kind === "split") expect(layout.first.direction).toBe("column");
    expect(
      state()
        .panes.flatMap((item) => item.tabIds)
        .sort(),
    ).toEqual(["page:knownHosts", "page:settings", "page:welcome"]);
  });

  it("activates the owning pane and preserves pinned status when reopening a tab", () => {
    state().openPage("welcome", { preview: false });
    state().openPage("settings", { preview: false });
    state().togglePin("page:settings");
    state().splitTab("page:settings", "row");
    const owner = state().activePaneId;
    state().activate("page:welcome");
    state().openPage("settings", { preview: false });
    expect(state().activePaneId).toBe(owner);
    expect(state().tabs.find((tab) => tab.id === "page:settings")?.pinned).toBe(true);
    expect(
      state().panes.every((item) => !item.activeId || item.tabIds.includes(item.activeId)),
    ).toBe(true);
  });

  it("restores nested layout, active tabs and displayed ordering", () => {
    state().openPage("welcome", { preview: false });
    state().openPage("settings", { preview: false });
    state().openPage("knownHosts", { preview: false });
    state().splitTab("page:settings", "row");
    state().splitTab("page:knownHosts", "column", "before", state().panes[0]!.id);
    const expected = {
      layout: state().layout,
      panes: state().panes,
      activePaneId: state().activePaneId,
    };
    const records = workspaceRecords();
    state().hydrate([]);
    state().hydrate(records);
    expect(state().layout).toEqual(expected.layout);
    expect(state().panes).toEqual(expected.panes);
    expect(state().activePaneId).toBe(expected.activePaneId);
  });

  it("keeps dirty editors on disconnect", () => {
    const id = "editor:s1:/a.txt";
    useEditors.setState({
      entries: {
        [id]: {
          tabId: id,
          sessionId: "s1",
          path: "/a.txt",
          name: "a.txt",
          content: "new",
          baseline: "old",
          loading: false,
          saving: false,
          error: null,
        },
      },
    });
    useWorkspace.setState({
      tabs: [{ id, kind: "editor", title: "a.txt", hostId: "a", pinned: false }],
      panes: [{ id: "pane-1", tabIds: [id], activeId: id }],
    });
    state().closeSession("s1");
    expect(state().tabs).toHaveLength(1);
    expect(useEditors.getState().entries[id]?.disconnected).toBe(true);
    expect(useEditors.getState().entries[id]?.content).toBe("new");
  });

  it("only closes other unpinned tabs in the requested group", () => {
    state().openPage("welcome", { preview: false });
    state().openPage("settings", { preview: false });
    state().openPage("knownHosts", { preview: false });
    state().splitTab("page:knownHosts", "row");
    state().closeOthers("page:welcome");
    expect(
      state()
        .tabs.map((tab) => tab.id)
        .sort(),
    ).toEqual(["page:knownHosts", "page:welcome"]);
  });

  it("asks once before closing a group of dirty editors", () => {
    const confirm = vi.fn();
    useDialogs.setState({ confirm });
    const id = "editor:s1:/a.txt";
    useEditors.setState({
      entries: {
        [id]: {
          tabId: id,
          sessionId: "s1",
          path: "/a.txt",
          name: "a.txt",
          content: "new",
          baseline: "old",
          loading: false,
          saving: false,
          error: null,
        },
      },
    });
    useWorkspace.setState({
      tabs: [{ id, kind: "editor", title: "a.txt", hostId: "a", pinned: false }],
      panes: [{ id: "pane-1", tabIds: [id], activeId: id }],
    });
    state().openPage("welcome", { preview: false });
    state().closeOthers("page:welcome");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(state().tabs).toHaveLength(2);
    confirm.mock.calls[0]![0].onConfirm();
    expect(state().tabs.map((tab) => tab.id)).toEqual(["page:welcome"]);
    expect(useEditors.getState().entries[id]).toBeUndefined();
  });
});

it("routes About into the existing Settings tab and selects its About section", () => {
  state().openPage("settings", { preview: false });
  state().openPage("about");
  expect(state().tabs.filter((tab) => tab.kind === "settings")).toHaveLength(1);
  expect(state().tabs.some((tab) => tab.kind === "about")).toBe(false);
  expect(state().activeId).toBe("page:settings");
  expect(useNavigation.getState().settingsSection).toBe("about");
});

it("opens monitoring and processes as unique peer tabs and closes them with their session", () => {
  const ssh = session("s1", "Alpha");
  state().openMonitor(ssh);
  state().openProcesses(ssh);
  state().openProcesses(ssh);
  expect(state().tabs.map((tab) => tab.kind)).toEqual(["monitor", "processes"]);
  state().openPage("welcome", { preview: false });
  state().closeSession(ssh.id);
  expect(state().tabs.map((tab) => tab.kind)).toEqual(["welcome"]);
});
