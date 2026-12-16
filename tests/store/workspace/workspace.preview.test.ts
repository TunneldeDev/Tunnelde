import { describe, expect, it } from "vitest";

import { useWorkspace, workspaceRecords } from "@/store/workspace";
import { useEditors } from "@/store/editors";

import { host, session, state } from "./workspace.testSupport";

describe("preview navigation tabs", () => {
  it("replaces the matching host preview in place and preserves kept or other previews", () => {
    state().openPage("welcome");
    state().openHost(host("a", "Alpha"));
    state().openTerminal(session("s1", "Alpha"), { replaceHostPreview: true });
    expect(state().panes[0]?.tabIds).toEqual(["page:welcome", "terminal:s1"]);
    expect(state().activeId).toBe("terminal:s1");
    expect(state().tabs.map(({ id }) => id)).not.toContain("host:a");

    state().openHost(host("a", "Alpha"));
    state().keepTab("host:a");
    state().openHost(host("b", "Beta"));
    state().openTerminal(session("s2", "Alpha"), { replaceHostPreview: true });
    expect(state().panes[0]?.tabIds).toEqual([
      "page:welcome",
      "terminal:s1",
      "host:a",
      "host:b",
      "terminal:s2",
    ]);
    expect(state().tabs.find(({ id }) => id === "host:b")?.preview).toBe(true);
  });

  it("keeps a dirty preview and promotes it before opening another preview", () => {
    const tabId = "editor:session-one:/file.txt";
    useWorkspace.setState({
      tabs: [
        {
          id: tabId,
          kind: "editor",
          title: "file.txt",
          hostId: null,
          pinned: false,
          preview: true,
        },
      ],
      panes: [{ id: "pane-1", tabIds: [tabId], activeId: tabId }],
      activeId: tabId,
    });
    useEditors.setState({
      entries: {
        [tabId]: {
          tabId,
          sessionId: "session-one",
          path: "/file.txt",
          name: "file.txt",
          content: "changed",
          baseline: "original",
          loading: false,
          saving: false,
          error: null,
        },
      },
    });
    state().openPage("knownHosts");
    expect(state().tabs.find((tab) => tab.id === tabId)?.preview).toBe(false);
    expect(
      state()
        .tabs.filter((tab) => tab.preview)
        .map((tab) => tab.id),
    ).toEqual(["page:knownHosts"]);
    expect(useEditors.getState().isDirty(tabId)).toBe(true);
  });

  it("reuses one preview slot in place across plugins, host details and pages", () => {
    state().openPage("welcome");
    state().openPluginDetail("official", "uuid", "UUID");
    state().openPage("settings");
    state().openHost(host("a", "Alpha"));
    expect(state().panes[0]?.tabIds).toEqual(["page:welcome", "host:a"]);
    expect(state().tabs.find((tab) => tab.id === "host:a")?.preview).toBe(true);
    expect(state().activeId).toBe("host:a");
  });

  it("keeps a preview on the second selection and creates a new preview for the next item", () => {
    state().openPluginDetail("official", "uuid", "UUID");
    state().openPluginDetail("official", "uuid", "UUID");
    expect(state().tabs[0]).toMatchObject({ preview: false, pinned: false });
    state().openPluginDetail("official", "other", "Other");
    state().openPage("knownHosts");
    expect(state().tabs.map((tab) => tab.id)).toEqual([
      "extension:official:uuid",
      "page:knownHosts",
    ]);
  });

  it("uses an independent preview slot in each pane and respects the locked destination", () => {
    state().openPage("welcome");
    state().openPage("settings");
    state().splitTab("page:settings", "row");
    const second = state().activePaneId;
    state().openPage("knownHosts");
    state().activatePane("pane-1");
    state().openHost(host("a", "Alpha"));
    expect(state().tabs.filter((tab) => tab.preview)).toHaveLength(2);
    state().togglePaneLock(second);
    state().openPluginDetail("official", "uuid", "UUID");
    expect(state().tabs.some((tab) => tab.id === "page:knownHosts")).toBe(false);
    expect(state().tabs.some((tab) => tab.id === "host:a")).toBe(true);
    expect(state().panes.find((pane) => pane.id === second)?.tabIds).toContain(
      "extension:official:uuid",
    );
  });

  it("keeps an existing fixed page fixed and activates its owning pane", () => {
    state().openPage("welcome");
    state().openPage("settings", { preview: false });
    state().splitTab("page:settings", "row");
    const owner = state().activePaneId;
    state().activatePane("pane-1");
    state().openPage("settings");
    expect(state().activePaneId).toBe(owner);
    expect(state().tabs.find((tab) => tab.id === "page:settings")?.preview).not.toBe(true);
  });

  it("never replaces terminals or explicitly opened file editors", () => {
    state().openTerminal(session("s1", "Terminal"));
    state().openSftp(session("s1", "Files"));
    state().openPage("settings");
    state().openPage("knownHosts");
    expect(state().tabs.map((tab) => tab.id)).toEqual([
      "terminal:s1",
      "sftp:s1",
      "page:knownHosts",
    ]);
  });

  it("promotes previews when pinned, moved or merged so groups retain at most one preview", () => {
    state().openPage("welcome");
    state().openPage("settings");
    state().togglePin("page:settings");
    expect(state().tabs.find((tab) => tab.id === "page:settings")).toMatchObject({
      preview: false,
      pinned: true,
    });
    state().openPage("knownHosts");
    state().splitTab("page:knownHosts", "row");
    state().openHost(host("a", "Alpha"));
    const second = state().activePaneId;
    state().activatePane("pane-1");
    state().openPluginView("uuid", "main", "UUID");
    state().closePane(second);
    expect(state().tabs.filter((tab) => tab.preview)).toHaveLength(1);
    expect(state().tabs.find((tab) => tab.id === "host:a")?.preview).toBe(false);
  });

  it("persists the replaceable state and restores it without changing pinned semantics", () => {
    state().openPage("welcome");
    state().openPage("settings");
    state().hydrate(workspaceRecords());
    expect(state().tabs.find((tab) => tab.id === "page:settings")).toMatchObject({
      preview: true,
      pinned: false,
    });
    state().openPage("knownHosts");
    expect(state().tabs.map((tab) => tab.id)).toEqual(["page:welcome", "page:knownHosts"]);
  });
});
