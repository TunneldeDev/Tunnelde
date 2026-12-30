import { beforeEach, describe, expect, it } from "vitest";
import { host, session, state } from "../../store/workspace/workspace.testSupport";
import { steps, type StepId } from "@/features/tour/catalog";
import { createTourNavigation } from "@/features/tour/navigation";
import { savedSidebar, useNavigation } from "@/store/workspace/navigation";
import { isTemporaryReveal } from "@/store/workspace/persistence";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { panelPresentation } from "@/store/workspace/panelPresentation";
import { markHostEditor, openHostEditor } from "@/store/workspace/hostEditor";
import { workspaceRecords } from "@/store/workspace";

const step = (id: StepId) => steps.find((item) => item.id === id)!;
beforeEach(() => {
  useNavigation.setState({ settingsSection: "general", settingsRequest: 0 });
  usePanelWindows.setState({ snapshot: { windows: [], panels: [], transfers: [] } });
});

describe("tour navigation", () => {
  it("hides transient navigation from autosave until the user keeps the page", () => {
    state().ensureWelcome();
    state().openHost(host("a", "Preview"));
    const before = workspaceRecords();
    const tour = createTourNavigation();
    tour.show(step("trusted"));
    expect(workspaceRecords()).toEqual(before);
    tour.show(step("rdp"));
    expect(workspaceRecords()).toEqual(before);
    tour.show(step("preferences"));
    state().renameTab("host:a", "Renamed");
    expect(workspaceRecords().find((item) => item.id === "host:a")?.title).toBe("Renamed");
    tour.keep();
    expect(workspaceRecords().some((item) => item.id === "page:settings")).toBe(true);
    expect(state().activeId).toBe("page:settings");
  });

  it("reveals a mounted terminal but never guesses between hidden sessions or connects one", () => {
    const tour = createTourNavigation();
    const fixture = document.createElement("div");
    document.body.append(fixture);
    try {
      function add(id: string) {
        state().openTerminal(session(id, id));
        const node = document.createElement("div");
        node.dataset.contentTabId = state().activeId!;
        node.hidden = true;
        const button = document.createElement("button");
        button.dataset.tour = "history";
        node.append(button);
        fixture.append(node);
        return button;
      }
      add("one");
      state().openPage("welcome");
      const before = workspaceRecords();
      expect(tour.show(step("history"))).toBe("terminal:one");
      expect(state().activeId).toBe("terminal:one");
      expect(state().tabs.some(isTemporaryReveal)).toBe(true);
      expect(workspaceRecords()).toEqual(before);
      tour.restore();
      expect(state().tabs.some(isTemporaryReveal)).toBe(false);
      expect(state().activeId).toBe("page:welcome");
      const second = add("two");
      state().activate("page:welcome");
      expect(tour.show(step("history"))).toBeUndefined();
      expect(state().activeId).toBe("page:welcome");
      second.disabled = true;
      expect(tour.show(step("history"))).toBe("terminal:one");
      state().activate("terminal:two");
      tour.restore();
      expect(state().activeId).toBe("terminal:two");
    } finally {
      tour.restore();
      fixture.remove();
    }
  });

  it("does not evict previews, discard a draft, or replace live sessions", () => {
    state().openTerminal(session("live", "Live"));
    const original = openHostEditor();
    markHostEditor(original, true, false);
    state().openHost(host("a", "Preview"));
    const before = state().tabs;
    const tour = createTourNavigation();
    const ssh = tour.show(step("sshAddress"));
    expect(tour.show(step("auth"))).toBe(ssh);
    expect(state().tabs.at(-1)?.hostEdit?.protocol).toBe("ssh");
    expect(workspaceRecords().some((record) => record.id === ssh)).toBe(false);
    const rdp = tour.show(step("rdp"));
    expect(rdp).not.toBe(ssh);
    expect(state().tabs.at(-1)?.hostEdit?.protocol).toBe("rdp");
    expect(state().tabs.some((tab) => tab.id === ssh)).toBe(false);
    tour.show(step("trusted"));
    expect(useNavigation.getState().settingsSection).toBe("security");
    expect(state().activeId).toBe("page:settings");
    tour.show(step("shortcuts"));
    expect(useNavigation.getState().settingsSection).toBe("shortcuts");
    tour.restore();
    expect(useNavigation.getState().settingsSection).toBe("general");
    expect(state().activeId).toBe("host:a");
    expect(state().tabs).toEqual(before);
  });

  it("retains the working tab on handoff, or when a temporary draft becomes dirty", () => {
    state().ensureWelcome();
    const tour = createTourNavigation();
    const vnc = tour.show(step("vnc"))!;
    tour.keep();
    tour.restore();
    expect(state().activeId).toBe(vnc);
    const ssh = tour.show(step("sshAddress"))!;
    markHostEditor(ssh, true, false);
    tour.restore();
    expect(state().activeId).toBe(ssh);
    expect(state().tabs.find((tab) => tab.id === ssh)?.hostEdit?.dirty).toBe(true);
  });

  it("restores a collapsed sidebar and respects panel ownership and later user navigation", () => {
    useNavigation.setState({ activeSidebar: "tasks", sidebarVisible: false });
    const tour = createTourNavigation();
    tour.show(step("market"));
    expect(useNavigation.getState()).toMatchObject({
      activeSidebar: "plugins",
      sidebarVisible: true,
    });
    expect(savedSidebar(useNavigation.getState())).toMatchObject({
      activeSidebar: "tasks",
      sidebarVisible: false,
    });
    tour.restore();
    expect(useNavigation.getState().visitedSidebars).toEqual(["hosts"]);
    expect(useNavigation.getState()).toMatchObject({
      activeSidebar: "tasks",
      sidebarVisible: false,
    });
    panelPresentation("plugins").setState({ preferred: "floating" });
    tour.show(step("market"));
    expect(panelPresentation("plugins").getState().open).toBe(false);
    usePanelWindows.setState({
      snapshot: {
        windows: [],
        panels: [{ panelId: "forwarding", windowId: "other", generation: 1 }],
        transfers: [],
      },
    });
    tour.show(step("local"));
    expect(useNavigation.getState().sidebarVisible).toBe(false);
    tour.show(step("groups"));
    useNavigation.getState().showSidebar("tasks");
    tour.restore();
    expect(useNavigation.getState()).toMatchObject({
      activeSidebar: "tasks",
      sidebarVisible: true,
    });
  });

  it("keeps a docked file preview open and only commits a sidebar when requested", () => {
    useNavigation.setState({ activeSidebar: "filePreview", sidebarVisible: true });
    const tour = createTourNavigation();
    tour.show(step("market"));
    expect(useNavigation.getState().activeSidebar).toBe("filePreview");
    tour.restore();
    useNavigation.getState().showSidebar("hosts");
    tour.show(step("market"));
    expect(savedSidebar(useNavigation.getState()).activeSidebar).toBe("hosts");
    tour.keep();
    expect(savedSidebar(useNavigation.getState()).activeSidebar).toBe("plugins");
    expect(useNavigation.getState().sidebarPreview).toBeUndefined();
  });

  it("only reveals existing Settings, preserving its drafts, search and selected section", () => {
    state().openPage("settings");
    useNavigation.getState().selectSettings("network");
    const request = useNavigation.getState().settingsRequest;
    state().openPage("welcome");
    const before = state().tabs;
    const tour = createTourNavigation();
    tour.show(step("trusted"));
    tour.show(step("shortcuts"));
    expect(state().activeId).toBe("page:settings");
    expect(useNavigation.getState()).toMatchObject({
      settingsSection: "network",
      settingsRequest: request,
    });
    tour.restore();
    expect(state().tabs).toEqual(before);
    expect(state().activeId).toBe("page:welcome");
    usePanelWindows.setState({
      snapshot: {
        windows: [],
        transfers: [],
        panels: [{ panelId: "settings-view:other", windowId: "other", generation: 1 }],
        settingsPages: [{ panelId: "settings-view:other", allowMove: true }],
      },
    });
    expect(tour.show(step("trusted"))).toBeUndefined();
    expect(state().activeId).toBe("page:welcome");
    usePanelWindows.setState({ snapshot: { windows: [], panels: [], transfers: [] } });
    state().hideTab("page:settings");
    tour.show(step("preferences"));
    expect(state().activeId).toBe("page:welcome");
    expect(state().tabs.find((tab) => tab.id === "page:settings")?.hidden).toBe(true);
  });
});
