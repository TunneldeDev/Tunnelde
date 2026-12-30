import { panelPresentation } from "@/store/workspace/panelPresentation";
import { SIDEBAR_VIEWS } from "@/lib/session/workspace/sidebarDock";
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { SidebarArea, SidebarContents } from "@/components/layout/sidebar/SidebarDock";
import { PanelHeader } from "@/components/layout/panels/WorkbenchPanel";
import { ActivityBar } from "@/components/layout/sidebar/ActivityBar";
import { ContextMenuHost } from "@/components/ui/overlay/ContextMenu";
import { PaneLayout } from "@/components/layout/panes/PaneLayout";
import { WorkspaceContents } from "@/components/layout/panes/TabContent";
import { useNavigation, type SidebarView } from "@/store/workspace/navigation";
import { usePlugins } from "@/store/plugins";
import { plugin } from "../../../fixtures/plugins";
import { useWorkspace, workspaceRecords } from "@/store/workspace";
import { useHosts } from "@/store/hosts/hosts";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";
import type { Host } from "@/lib/api/types";
import { SIDEBAR_MIME, TAB_MIME } from "@/lib/session/workspace/sidebarDock";
import { BackgroundTasks, BackgroundTaskStatusButton } from "@/features/tasks/BackgroundTasks";
import { useBackgroundTaskPanel } from "@/store/backgroundTaskPanel";
import { OutputStatusButton } from "@/features/output/OutputStatusButton";
import { habitStorage } from "@/lib/habits/storage";
vi.mock("@/features/terminal/components/TerminalPage", () => ({ TerminalPage: () => null }));

const { mounted, unmounted } = vi.hoisted(() => ({ mounted: vi.fn(), unmounted: vi.fn() }));
vi.mock("@/components/layout/hosts/HostTree", () => ({ HostTree: () => <List view="hosts" /> }));
vi.mock("@/features/plugins/components/PluginsSidebar", () => ({
  PluginsSidebar: () => <List view="plugins" />,
}));
vi.mock("@/features/plugins/components/PluginSidebarPanel", () => ({
  PluginSidebarPanel: ({ view }: { view: SidebarView }) => <List view={view} />,
}));
vi.mock("@/features/settings/knownHosts/TrustedHostsSidebar", () => ({
  TrustedHostsSidebar: () => <List view="knownHosts" />,
}));
vi.mock("@/features/welcome/WelcomePage", () => ({ WelcomePage: () => <div>Workspace page</div> }));

function List({ view }: { view: SidebarView }) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    mounted(view);
    return () => {
      unmounted(view);
    };
  }, [view]);
  return (
    <section className="sidebar">
      <PanelHeader view={view} />
      <input
        aria-label={`${view} search`}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <details>
        <summary>{view} details</summary>Retained disclosure
      </details>
    </section>
  );
}

function Shell() {
  return (
    <>
      <ActivityBar />
      <ContextMenuHost />
      <SidebarArea />
      <SidebarContents />
      <PaneLayout />
      <WorkspaceContents />
    </>
  );
}
function transfer(id = "sidebar:hosts") {
  const data = new Map([
    [TAB_MIME, id],
    [SIDEBAR_MIME, id.slice(8)],
  ]);
  return {
    types: [...data.keys()],
    getData: (key: string) => data.get(key) ?? "",
    setData: (key: string, value: string) => {
      data.set(key, value);
    },
    effectAllowed: "move",
    dropEffect: "none",
  };
}
function drop(target: Element, x: number, y: number, id = "sidebar:hosts") {
  const event = createEvent.drop(target, { dataTransfer: transfer(id) });
  Object.defineProperties(event, { clientX: { value: x }, clientY: { value: y } });
  fireEvent(target, event);
}
beforeEach(async () => {
  vi.clearAllMocks();
  for (const view of SIDEBAR_VIEWS)
    panelPresentation(view).setState({ open: false, preferred: null });
  await i18n.changeLanguage("en-US");
  usePlugins.setState({ items: [] });
  useBackgroundTaskPanel.setState({ open: false, pinned: false, bounds: null });
  habitStorage.removeItem("tunnelde.forwarding.sources");
  habitStorage.removeItem("tunnelde.forwarding.sourceMap");
  useForwardingHosts.setState({ hosts: [], loaded: true, loading: false });
  useNavigation.setState({
    activeSidebar: "hosts",
    sidebarVisible: true,
    visitedSidebars: ["hosts"],
    forwardingTarget: null,
  });
  useWorkspace.setState({
    tabs: [],
    panes: [{ id: "pane-1", tabIds: [], activeId: null }],
    activePaneId: "pane-1",
    activeId: null,
    split: null,
    layout: { kind: "pane", paneId: "pane-1" },
  });
  useWorkspace.getState().openPage("welcome");
});

describe("sidebar panel docking", () => {
  it.each([
    ["left", 10, 200, "row", "first"],
    ["right", 490, 200, "row", "second"],
    ["top", 250, 10, "column", "first"],
    ["bottom", 250, 390, "column", "second"],
  ] as const)(
    "moves forwarding to the %s edge and restores its state",
    async (_edge, x, y, direction, side) => {
      useHosts.setState({ hosts: [{ id: "one", name: "Server one" }] as Host[] });
      useForwardingHosts.setState({
        hosts: [{ id: "forward-one", name: "Server one" } as Host],
        loaded: true,
        loading: false,
        load: async () => true,
      });
      const rendered = render(<Shell />);
      const icon = screen.getByRole("button", { name: "Forwarding" });
      fireEvent.click(icon);
      fireEvent.click(screen.getByRole("button", { name: "Server one" }));
      await act(async () => {});
      const panel = document.querySelector<HTMLDivElement>('[data-sidebar-panel="forwarding"]');
      const title = panel!.querySelector(".sidebar-drag-title")!;
      const data = transfer("sidebar:forwarding");
      fireEvent.dragStart(title, { dataTransfer: data });
      expect(data.getData(TAB_MIME)).toBe("sidebar:forwarding");
      const body = rendered.container.querySelector(".pane__body")!;
      vi.spyOn(body, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 500,
        height: 400,
        right: 500,
        bottom: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      drop(body, x, y, "sidebar:forwarding");
      const state = useWorkspace.getState();
      expect(state.layout.kind).toBe("split");
      if (state.layout.kind !== "split") throw Error("Expected split");
      expect(state.layout.direction).toBe(direction);
      const owner = state.panes.find((pane) => pane.tabIds.includes("sidebar:forwarding"))!;
      expect(state.layout[side]).toEqual({ kind: "pane", paneId: owner.id });
      await waitFor(() => expect(panel!.closest('[data-docked="true"]')).toBeTruthy());
      const layout = state.layout;
      fireEvent.click(icon);
      expect(icon.getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(icon);
      expect(screen.getByRole("button", { name: "Server one" })).toBeTruthy();
      expect(useWorkspace.getState().layout).toEqual(layout);
      expect(workspaceRecords().some((record) => record.id === "sidebar:forwarding")).toBe(true);
      drop(screen.getByRole("navigation", { name: "Workspace" }), 20, 60, "sidebar:forwarding");
      await waitFor(() => expect(panel!.closest(".sidebar-view")).toBeTruthy());
    },
  );

  it("docks background tasks from the floating window and restores it through the status button", () => {
    useBackgroundTaskPanel.setState({ open: true, pinned: false, bounds: null });
    render(
      <>
        <Shell />
        <BackgroundTasks />
        <BackgroundTaskStatusButton />
      </>,
    );
    const dialog = screen.getByRole("dialog", { name: "Background tasks" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move into workspace" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move into workspace" }));
    expect(screen.queryByRole("dialog", { name: "Background tasks" })).toBeNull();
    const id = "sidebar:tasks";
    expect(useWorkspace.getState().tabs.some((tab) => tab.id === id)).toBe(true);
    expect(
      screen.getByRole("region", { name: "Background tasks" }).closest('[data-docked="true"]'),
    ).toBeTruthy();
    const status = document.querySelector<HTMLButtonElement>("[data-task-trigger]")!;
    fireEvent.click(status);
    expect(screen.getByRole("dialog", { name: "Background tasks" })).toBe(dialog);
    expect(useWorkspace.getState().tabs.some((tab) => tab.id === id)).toBe(false);
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    fireEvent.click(within(nav).getByRole("button", { name: "Background tasks" }));
    expect(screen.queryByRole("dialog", { name: "Background tasks" })).toBeNull();
    expect(screen.getByRole("region", { name: "Background tasks" })).toBe(dialog);
    expect(dialog.closest(".sidebar-view")).toBeTruthy();
    expect(status.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(status);
    expect(screen.getByRole("dialog", { name: "Background tasks" })).toBe(dialog);
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Background tasks" })).getByRole("button", {
        name: "Close",
      }),
    );
    expect(screen.queryByRole("dialog", { name: "Background tasks" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Background tasks" })).toBeNull();
  });
  it("opens a hidden docked task panel through the F1 task action without a duplicate window", async () => {
    render(
      <>
        <Shell />
        <BackgroundTasks />
      </>,
    );
    act(() => useWorkspace.getState().openSidebar("tasks"));
    act(() => useWorkspace.getState().toggleDockedSidebar("tasks"));
    expect(useWorkspace.getState().tabs.find((tab) => tab.id === "sidebar:tasks")?.hidden).toBe(
      true,
    );
    await act(async () => useBackgroundTaskPanel.getState().show());
    expect(useWorkspace.getState().tabs.find((tab) => tab.id === "sidebar:tasks")?.hidden).toBe(
      false,
    );
    expect(screen.queryByRole("dialog", { name: "Background tasks" })).toBeNull();
    expect(screen.getByRole("region", { name: "Background tasks" })).toBeTruthy();
  });
  it("collapses and restores a docked AI panel through its activity icon while preserving its DOM, draft and split", () => {
    usePlugins.setState({
      items: [
        {
          ...plugin,
          status: "running",
          views: [
            { id: "chat", title: "AI assistant", location: "sidebar", kind: "chat", icon: "bot" },
          ],
        },
      ],
    });
    render(<Shell />);
    fireEvent.click(screen.getByRole("button", { name: "AI assistant" }));
    const view = "plugin:formatter:chat";
    const input = screen.getByRole("textbox", { name: `${view} search` });
    fireEvent.change(input, { target: { value: "Keep this draft and live session" } });
    act(() => useWorkspace.getState().splitTab(`sidebar:${view}`, "row", "after", "pane-1"));
    const initial = useWorkspace.getState().layout;
    if (initial.kind === "split") act(() => useWorkspace.getState().resizeSplit(initial.id, 0.7));
    const layout = useWorkspace.getState().layout;
    const icon = screen.getByRole("button", { name: "AI assistant" });
    expect(icon.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(icon);
    expect(icon.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("textbox", { name: `${view} search` })).toBeNull();
    expect(document.querySelectorAll(".pane")).toHaveLength(1);
    expect(useWorkspace.getState().layout).toEqual(layout);
    fireEvent.click(icon);
    expect(screen.getByRole("textbox", { name: `${view} search` })).toBe(input);
    expect((input as HTMLInputElement).value).toBe("Keep this draft and live session");
    expect(icon.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelectorAll(".pane")).toHaveLength(2);
    expect(useWorkspace.getState().layout).toEqual(layout);
    expect(mounted.mock.calls.filter(([name]) => name === view)).toHaveLength(1);
    expect(unmounted).not.toHaveBeenCalled();
  });

  it("discovers contributed chat sidebars and preserves their live draft when docked and restored", () => {
    usePlugins.setState({
      items: [
        {
          ...plugin,
          status: "running",
          views: [
            { id: "chat", title: "AI assistant", location: "sidebar", kind: "chat", icon: "bot" },
          ],
        },
      ],
    });
    render(<Shell />);
    fireEvent.click(screen.getByRole("button", { name: "AI assistant" }));
    const view = "plugin:formatter:chat";
    const id = `sidebar:${view}`;
    const input = screen.getByRole("textbox", { name: `${view} search` });
    fireEvent.change(input, { target: { value: "Keep this conversation draft" } });
    act(() => useWorkspace.getState().splitTab(id, "column", "after", "pane-1"));
    expect(input.closest('[data-docked="true"]')).toBeTruthy();
    expect(useWorkspace.getState().tabs.find((tab) => tab.id === id)?.title).toBe("AI assistant");
    const docked = useWorkspace.getState();
    fireEvent.contextMenu(screen.getByRole("button", { name: "AI assistant" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "AI assistant" }));
    expect(useWorkspace.getState()).toBe(docked);
    expect(screen.getByRole("textbox", { name: `${view} search` })).toBe(input);
    fireEvent.contextMenu(screen.getByRole("navigation", { name: "Workspace" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Restore default icons" }));
    const records = workspaceRecords();
    act(() => useWorkspace.getState().hydrate(records));
    expect(useWorkspace.getState().tabs.some((tab) => tab.id === id)).toBe(true);
    act(() => useWorkspace.getState().returnSidebar(view));
    expect(screen.getByRole("textbox", { name: `${view} search` })).toBe(input);
    expect((input as HTMLInputElement).value).toBe("Keep this conversation draft");
    expect(mounted.mock.calls.filter(([name]) => name === view)).toHaveLength(1);
    expect(unmounted).not.toHaveBeenCalled();
  });

  it("leaves the sidebar in place when dragging its title is cancelled", () => {
    const view = render(<Shell />);
    const title = view.container.querySelector(".sidebar-drag-title")!;
    const data = transfer();
    fireEvent.dragStart(title, { dataTransfer: data });
    expect(data.getData(TAB_MIME)).toBe("sidebar:hosts");
    expect(data.getData(SIDEBAR_MIME)).toBe("hosts");
    fireEvent.dragEnd(title, { dataTransfer: data });
    expect(useWorkspace.getState().tabs.map((tab) => tab.kind)).toEqual(["welcome"]);
    expect(
      screen.getByRole("textbox", { name: "hosts search" }).closest(".sidebar-view"),
    ).toBeTruthy();
  });

  it("docks into a tab strip and returns through the activity bar with the same list and search state", () => {
    const view = render(<Shell />);
    const input = screen.getByRole("textbox", { name: "hosts search" });
    fireEvent.change(input, { target: { value: "production" } });
    drop(view.container.querySelector(".pane__tabs")!, 150, 15);
    expect(input.closest('[data-docked="true"]')).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "hosts search" })).toBe(input);
    fireEvent.click(screen.getByRole("button", { name: "Hosts" }));
    expect(useWorkspace.getState().tabs.filter((tab) => tab.kind === "sidebar")).toHaveLength(1);
    drop(screen.getByRole("navigation", { name: "Workspace" }), 20, 60);
    expect(input.closest(".sidebar-view")).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe("production");
    expect(mounted).toHaveBeenCalledExactlyOnceWith("hosts");
    expect(unmounted).not.toHaveBeenCalled();
  });

  it.each([
    ["left", 10, 200, "row", "first"],
    ["right", 490, 200, "row", "second"],
    ["top", 250, 10, "column", "first"],
    ["bottom", 250, 390, "column", "second"],
  ] as const)(
    "drops a sidebar at the %s edge of an existing pane",
    (_edge, x, y, direction, side) => {
      const view = render(<Shell />);
      const body = view.container.querySelector(".pane__body")!;
      vi.spyOn(body, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 500,
        height: 400,
        right: 500,
        bottom: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      drop(body, x, y);
      const state = useWorkspace.getState();
      expect(state.panes).toHaveLength(2);
      expect(state.layout.kind).toBe("split");
      if (state.layout.kind !== "split") throw Error("Expected split");
      expect(state.layout.direction).toBe(direction);
      const owner = state.panes.find((pane) => pane.tabIds.includes("sidebar:hosts"))!;
      expect(state.layout[side]).toEqual({ kind: "pane", paneId: owner.id });
      expect(
        screen.getByRole("textbox", { name: "hosts search" }).closest('[data-docked="true"]'),
      ).toBeTruthy();
      expect(mounted).toHaveBeenCalledTimes(1);
      expect(unmounted).not.toHaveBeenCalled();
    },
  );

  it("closes a docked panel without reopening the sidebar, then restores its position through activity navigation", () => {
    render(<Shell />);
    const input = screen.getByRole("textbox", { name: "hosts search" });
    fireEvent.click(screen.getByRole("button", { name: i18n.t("docking.moveToWorkspace") }));
    fireEvent.click(screen.getByRole("menuitem", { name: i18n.t("docking.moveBottom") }));
    expect(useWorkspace.getState().split).toBe("column");
    const layout = useWorkspace.getState().layout;
    const group = useWorkspace.getState().activePaneId;
    fireEvent.click(
      within(screen.getByRole("tab", { name: "Hosts" })).getByRole("button", {
        name: i18n.t("tab.close"),
      }),
    );
    expect(screen.queryByRole("textbox", { name: "hosts search" })).toBeNull();
    expect(input.closest(".sidebar-view")).toBeNull();
    expect(useWorkspace.getState().layout).toEqual(layout);
    fireEvent.click(screen.getByRole("button", { name: "Hosts" }));
    expect(screen.getByRole("textbox", { name: "hosts search" })).toBe(input);
    expect(input.closest('[data-docked="true"]')).toBeTruthy();
    expect(useWorkspace.getState().activePaneId).toBe(group);
    expect(useWorkspace.getState().layout).toEqual(layout);
    expect(unmounted).not.toHaveBeenCalled();
  });

  it.each([
    ["left", "row", "before"],
    ["right", "row", "after"],
    ["top", "column", "before"],
    ["bottom", "column", "after"],
  ] as const)(
    "closing the %s pane does not reopen its panel in the remaining pane",
    (_edge, direction, position) => {
      const rendered = render(<Shell />);
      const input = screen.getByRole("textbox", { name: "hosts search" });
      fireEvent.change(input, { target: { value: "Keep this search" } });
      act(() => useWorkspace.getState().splitTab("sidebar:hosts", direction, position, "root"));
      act(() => {
        useWorkspace.getState().togglePaneLock("pane-1");
        useWorkspace.getState().close("page:welcome");
      });
      const { layout, activePaneId: owner } = useWorkspace.getState();
      const group = rendered.container.querySelector(`[data-pane-id="${owner}"]`)!;
      fireEvent.click(within(group as HTMLElement).getByRole("button", { name: "More" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Close pane" }));
      expect(screen.queryByRole("textbox", { name: "hosts search" })).toBeNull();
      expect(useWorkspace.getState().tabs.find((tab) => tab.id === "sidebar:hosts")?.hidden).toBe(
        true,
      );
      expect(useWorkspace.getState().layout).toEqual(layout);
      fireEvent.click(screen.getByRole("button", { name: "Hosts" }));
      expect(screen.getByRole("textbox", { name: "hosts search" })).toBe(input);
      expect((input as HTMLInputElement).value).toBe("Keep this search");
      expect(useWorkspace.getState().activePaneId).toBe(owner);
      expect(useWorkspace.getState().layout).toEqual(layout);
      expect(unmounted).not.toHaveBeenCalled();
    },
  );

  it.each([["output", "Output"]] as const)(
    "keeps %s closed after closing its pane and restores it through the status bar",
    (view, title) => {
      const rendered = render(
        <>
          <Shell />
          <BackgroundTasks />
          <BackgroundTaskStatusButton />
          <OutputStatusButton />
        </>,
      );
      act(() => useNavigation.getState().showSidebar(view));
      act(() => useWorkspace.getState().splitTab(`sidebar:${view}`, "column", "after", "root"));
      const { layout, activePaneId: owner } = useWorkspace.getState();
      const panel = document.querySelector(`[data-sidebar-panel="${view}"]`)!;
      const group = rendered.container.querySelector(`[data-pane-id="${owner}"]`)!;
      fireEvent.click(within(group as HTMLElement).getByRole("button", { name: "More" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Close pane" }));
      expect(panel.hasAttribute("hidden")).toBe(true);
      expect(screen.queryByRole("region", { name: title })).toBeNull();
      expect(panel.closest(".sidebar-view")).toBeNull();
      expect(useWorkspace.getState().layout).toEqual(layout);
      expect(screen.queryByRole("dialog", { name: "Background tasks" })).toBeNull();
      const status = document.querySelector(".output-status")!;
      expect(status.getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(status);
      expect(panel.hasAttribute("hidden")).toBe(false);
      expect(screen.getByRole("region", { name: title })).toBeTruthy();
      expect(status.getAttribute("aria-expanded")).toBe("true");
      expect(useWorkspace.getState().activePaneId).toBe(owner);
      expect(useWorkspace.getState().layout).toEqual(layout);
      fireEvent.click(
        within(screen.getByRole("tab", { name: title })).getByRole("button", { name: "Close tab" }),
      );
      expect(panel.hasAttribute("hidden")).toBe(true);
      expect(screen.queryByRole("region", { name: title })).toBeNull();
      expect(status.getAttribute("aria-expanded")).toBe("false");
    },
  );

  it("preserves plugin list state through pane moves and a return to the sidebar", () => {
    render(<Shell />);
    act(() => useNavigation.getState().showSidebar("plugins"));
    const input = screen.getByRole("textbox", { name: "plugins search" });
    fireEvent.change(input, { target: { value: "palette" } });
    act(() => useWorkspace.getState().splitTab("sidebar:plugins", "row", "after", "pane-1"));
    act(() => useWorkspace.getState().moveTab("sidebar:plugins", "pane-1"));
    act(() => useWorkspace.getState().returnSidebar("plugins"));
    expect(screen.getByRole("textbox", { name: "plugins search" })).toBe(input);
    expect((input as HTMLInputElement).value).toBe("palette");
    expect(mounted.mock.calls.filter(([name]) => name === "plugins")).toHaveLength(1);
    expect(unmounted).not.toHaveBeenCalled();
  });

  it("routes a drop over another sidebar's portal content back to the original list", () => {
    render(<Shell />);
    act(() => useWorkspace.getState().splitTab("sidebar:plugins", "row", "after", "pane-1"));
    const plugin = screen.getByRole("textbox", { name: "plugins search" });
    drop(screen.getByRole("textbox", { name: "hosts search" }), 20, 90, "sidebar:plugins");
    expect(useWorkspace.getState().tabs.some((tab) => tab.id === "sidebar:plugins")).toBe(false);
    expect(useNavigation.getState().activeSidebar).toBe("plugins");
    expect(screen.getByRole("textbox", { name: "plugins search" })).toBe(plugin);
    expect(plugin.closest(".sidebar-view")).toBeTruthy();
    expect(unmounted).not.toHaveBeenCalled();
  });

  it("restores a docked list at startup without creating another sidebar instance", () => {
    useWorkspace.getState().splitTab("sidebar:plugins", "column", "after", "pane-1");
    const records = workspaceRecords();
    useNavigation.setState({
      activeSidebar: "hosts",
      sidebarVisible: true,
      visitedSidebars: ["hosts"],
    });
    useWorkspace.getState().hydrate(records);
    render(<Shell />);
    expect(
      screen.getByRole("textbox", { name: "plugins search" }).closest('[data-docked="true"]'),
    ).toBeTruthy();
    expect(document.querySelectorAll('[data-sidebar-panel="plugins"]')).toHaveLength(1);
    expect(mounted.mock.calls.filter(([name]) => name === "plugins")).toHaveLength(1);
    expect(unmounted).not.toHaveBeenCalled();
  });
});

it("retains input, disclosure, focus and scroll when moving the same panel among three presentations", async () => {
  const { setPanelLocation } = await import("@/lib/panels/presentation/controller");
  const { FloatingPanelLayer } = await import("@/components/layout/sidebar/SidebarDock");
  render(
    <>
      <Shell />
      <FloatingPanelLayer />
    </>,
  );
  const input = screen.getByRole("textbox", { name: "hosts search" });
  fireEvent.change(input, { target: { value: "retained draft" } });
  const owner = input.closest("[data-sidebar-panel]")!;
  owner.scrollTop = 123;
  const disclosure = owner.querySelector("details")!;
  disclosure.open = true;
  input.focus();
  const starts = mounted.mock.calls.filter(([id]) => id === "hosts").length;
  for (const location of ["floating", "workspace", "sidebar", "floating", "sidebar"] as const) {
    await act(async () => {
      setPanelLocation("hosts", location);
    });
    expect(screen.getByRole("textbox", { name: "hosts search" })).toBe(input);
    expect(input).toHaveProperty("value", "retained draft");
    expect(owner.scrollTop).toBe(123);
    expect(disclosure.open).toBe(true);
    expect(document.activeElement, location).toBe(input);
  }
  expect(mounted.mock.calls.filter(([id]) => id === "hosts")).toHaveLength(starts);
  expect(unmounted).not.toHaveBeenCalledWith("hosts");
});

it("removes an uninstalled contribution without resurrecting a ghost slot or closing other panels", async () => {
  const view = "plugin:formatter:chat" as const;
  usePlugins.setState({
    items: [
      {
        ...plugin,
        status: "running",
        views: [{ id: "chat", title: "AI assistant", location: "sidebar", kind: "chat" }],
      },
    ],
  });
  const { setPanelLocation } = await import("@/lib/panels/presentation/controller");
  const { FloatingPanelLayer } = await import("@/components/layout/sidebar/SidebarDock");
  render(
    <>
      <Shell />
      <FloatingPanelLayer />
    </>,
  );
  act(() => {
    setPanelLocation(view, "floating");
    setPanelLocation("tasks", "workspace");
  });
  expect(screen.getByRole("textbox", { name: `${view} search` })).toBeTruthy();
  act(() => usePlugins.setState({ items: [] }));
  expect(panelPresentation(view).getState().open).toBe(false);
  expect(useNavigation.getState().visitedSidebars).not.toContain(view);
  expect(screen.queryByRole("textbox", { name: `${view} search` })).toBeNull();
  expect(useWorkspace.getState().tabs.some((tab) => tab.id === "sidebar:tasks")).toBe(true);
});
