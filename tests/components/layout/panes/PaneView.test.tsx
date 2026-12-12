import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/layout/panes/TabContent", () => ({ TabContent: () => null }));

import "@/i18n/i18n";
import { zoneOf } from "@/components/layout/panes/PaneView";
import { PaneLayout } from "@/components/layout/panes/PaneLayout";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { useSettings } from "@/store/preferences/settings";
import { useWorkspace } from "@/store/workspace";
import { useContextMenu } from "@/store/ui/contextMenu";
import { beginFilePaneDrag, clearFilePaneDrag, FILE_PANE_MIME } from "@/lib/session/drag/filePaneDrag";
import { usePluginTabBar, useTabBarContent } from "@/store/workspace/tabBar";

beforeEach(() => {
  usePluginTabBar.setState({ items: [], revision: -1 });
  useTabBarContent.setState({ items: [] });
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  useWorkspace.setState({
    tabs: ["a", "b", "c"].map((id) => ({
      id,
      kind: "terminal",
      title: id.toUpperCase(),
      hostId: id,
      pinned: false,
    })),
    panes: [
      { id: "first", tabIds: ["a", "b"], activeId: "a" },
      { id: "second", tabIds: ["c"], activeId: "c" },
    ],
    activePaneId: "first",
    activeId: "a",
    split: "row",
    layout: {
      kind: "split",
      id: "split",
      direction: "row",
      ratio: 0.5,
      first: { kind: "pane", paneId: "first" },
      second: { kind: "pane", paneId: "second" },
    },
  });
});

it("projects real plugin-view tabs to the public plugin kind for both tab-bar slots", () => {
  useWorkspace.setState({
    tabs: [
      {
        id: "plugin:sample:main",
        kind: "pluginView",
        title: "Sample",
        hostId: null,
        pinned: false,
      },
    ],
    panes: [{ id: "first", tabIds: ["plugin:sample:main"], activeId: "plugin:sample:main" }],
    activeId: "plugin:sample:main",
    layout: { kind: "pane", paneId: "first" },
  });
  usePluginTabBar.setState({
    items: (["leading", "trailing"] as const).map((placement) => ({
      id: placement,
      title: placement,
      kind: "button",
      command: "run",
      token: placement,
      pluginId: "sample",
      pluginName: "Sample",
      priority: 0,
      disabled: false,
      when: null,
      options: [],
      value: null,
      icon: "play",
      placement,
    })),
  });
  render(<PaneLayout />);
  for (const placement of ["leading", "trailing"])
    expect(screen.getByRole("button", { name: `Sample: ${placement}` })).toBeTruthy();
});

describe("workspace drop targets", () => {
  it("accepts a detached file panel in a tab strip and consumes its drag token once", () => {
    const { container } = render(<PaneLayout />);
    const strip = container.querySelector('[data-pane-id="second"] .pane__tabs')!;
    const onMoved = vi.fn();
    const token = beginFilePaneDrag(
      { source: { kind: "local" }, path: "C:\\work", ownerSessionId: "session" },
      "This computer",
      onMoved,
    );
    const dataTransfer = {
      types: [FILE_PANE_MIME],
      getData: (type: string) => (type === FILE_PANE_MIME ? token : ""),
      dropEffect: "none",
    };
    const hover = fireEvent.dragOver(strip, { clientX: 200, dataTransfer });
    expect(hover).toBe(false);
    expect(dataTransfer.dropEffect).toBe("move");
    expect(useWorkspace.getState().tabs).toHaveLength(3);
    fireEvent.drop(strip, { clientX: 200, dataTransfer });
    const tab = useWorkspace.getState().tabs.find((item) => item.filePane)!;
    expect(useWorkspace.getState().panes.find((pane) => pane.id === "second")?.tabIds).toEqual([
      "c",
      tab.id,
    ]);
    expect(onMoved).toHaveBeenCalledOnce();
    fireEvent.drop(strip, { clientX: 200, dataTransfer });
    expect(useWorkspace.getState().tabs).toHaveLength(4);
    expect(onMoved).toHaveBeenCalledOnce();
  });

  it("docks a dragged file panel beside an existing pane", () => {
    const { container } = render(<PaneLayout />);
    const body = container.querySelector('[data-pane-id="first"] .pane__body') as HTMLElement;
    vi.spyOn(body, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 400,
    } as DOMRect);
    const onMoved = vi.fn();
    const token = beginFilePaneDrag(
      { source: { kind: "local" }, path: "C:\\work", ownerSessionId: "session" },
      "This computer",
      onMoved,
    );
    const dataTransfer = {
      types: [FILE_PANE_MIME],
      getData: (type: string) => (type === FILE_PANE_MIME ? token : ""),
      dropEffect: "move",
    };
    fireEvent.drop(body, { clientX: 100, clientY: 200, dataTransfer });
    const tab = useWorkspace.getState().tabs.find((item) => item.filePane);
    expect(tab?.filePane?.path).toBe("C:\\work");
    expect(onMoved).toHaveBeenCalledOnce();
    expect(
      useWorkspace.getState().panes.find((pane) => pane.tabIds.includes(tab!.id))?.id,
    ).not.toBe("first");
    clearFilePaneDrag();
  });
  it("offers generous edge targets, an attainable center, and all four corners", () => {
    const element = document.createElement("div");
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 400,
    } as DOMRect);
    expect(zoneOf(element, { clientX: 130, clientY: 200 })).toBe("left");
    expect(zoneOf(element, { clientX: 270, clientY: 200 })).toBe("right");
    expect(zoneOf(element, { clientX: 200, clientY: 130 })).toBe("top");
    expect(zoneOf(element, { clientX: 200, clientY: 270 })).toBe("bottom");
    expect(zoneOf(element, { clientX: 200, clientY: 200 })).toBeNull();
    expect(zoneOf(element, { clientX: 30, clientY: 10 })).toBe("top");
    expect(zoneOf(element, { clientX: 10, clientY: 30 })).toBe("left");
  });
});

describe("workspace group actions", () => {
  it("marks navigation previews and keeps them open by double click or context menu", () => {
    useWorkspace.getState().openPage("settings");
    render(<PaneLayout />);
    const tab = screen.getByRole("tab", { name: "Settings" });
    const originalIcon = tab.querySelector(":scope > svg")?.outerHTML;
    expect(tab.classList.contains("is-preview")).toBe(true);
    fireEvent.doubleClick(tab);
    expect(tab.classList.contains("is-preview")).toBe(false);
    expect(tab.querySelector(":scope > svg")?.outerHTML).toBe(originalIcon);
    fireEvent.doubleClick(tab);
    expect(tab.querySelector(":scope > svg")?.outerHTML).toBe(originalIcon);
    expect(useWorkspace.getState().tabs.find((tab) => tab.id === "page:settings")?.pinned).toBe(
      false,
    );
    act(() => useWorkspace.getState().openPage("knownHosts"));
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Trusted hosts" }));
    // The action is available independently of the old pinned-tab behavior.
    const action = useContextMenu.getState().menu?.items.find((item) => item.label === "Keep open");
    act(() => action?.onSelect?.());
    expect(useWorkspace.getState().tabs.find((tab) => tab.id === "page:knownHosts")?.preview).toBe(
      false,
    );
  });
  it("retains page icons for saved pinned tabs and when pinning through the menu", () => {
    useWorkspace.getState().openPage("settings");
    useWorkspace.getState().togglePin("page:settings");
    render(<PaneLayout />);
    const tab = screen.getByRole("tab", { name: "Settings" });
    expect(tab.querySelector(".lucide-settings")).toBeTruthy();
    expect(tab.querySelector(".lucide-pin")).toBeNull();
    expect(tab.classList.contains("is-preview")).toBe(false);
    fireEvent.contextMenu(tab);
    const action = useContextMenu.getState().menu?.items.find((item) => item.label === "Unpin tab");
    expect(action).toBeTruthy();
    act(() => action?.onSelect?.());
    expect(useWorkspace.getState().tabs.find((item) => item.id === "page:settings")?.pinned).toBe(
      false,
    );
    expect(tab.querySelector(".lucide-settings")).toBeTruthy();
    expect(tab.classList.contains("is-preview")).toBe(false);
  });
  it("marks the locked destination and routes a new page there after another pane is focused", () => {
    const { container } = render(<PaneLayout />);
    const first = container.querySelector('[data-pane-id="first"]') as HTMLElement;
    fireEvent.click(
      within(first).getByRole("button", { name: "Lock as the default pane for new pages" }),
    );
    expect(
      within(first)
        .getByRole("button", { name: "Unlock the default pane for new pages" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "C" }));
    act(() => {
      useWorkspace.getState().openPage("settings");
    });
    expect(useWorkspace.getState().panes.find((pane) => pane.id === "first")?.tabIds).toContain(
      "page:settings",
    );
  });

  it("offers all tabs in the More menu so overflow tabs remain reachable", () => {
    const { container } = render(<PaneLayout />);
    fireEvent.click(
      within(container.querySelector('[data-pane-id="first"]') as HTMLElement).getByRole("button", {
        name: "More",
      }),
    );
    fireEvent.click(screen.getByRole("menuitemradio", { name: "B" }));
    expect(useWorkspace.getState().activeId).toBe("b");
  });

  it("keeps group actions outside the scrolling tablist and exposes group close through More", () => {
    const { container } = render(<PaneLayout />);
    const headers = [...container.querySelectorAll<HTMLElement>(".pane__header")];
    expect(headers).toHaveLength(2);
    expect(container.querySelector(".pane__tabs-close")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close pane" })).toBeNull();
    for (const header of headers) {
      const tabs = within(header).getByRole("tablist");
      const more = within(header).getByRole("button", { name: "More" });
      expect(tabs.contains(more)).toBe(false);
      expect(within(tabs).getAllByRole("button", { name: "Close tab" })).toHaveLength(
        header === headers[0] ? 2 : 1,
      );
    }
    expect(within(headers[1]!).queryByRole("button", { name: "Split right" })).toBeNull();
    fireEvent.click(within(headers[1]!).getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: "Close pane" })).toBeTruthy();
    expect(
      (screen.getByRole("menuitem", { name: "Split right" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("closing a group preserves its tabs and returns focus to the surviving group", async () => {
    const { container } = render(<PaneLayout />);
    const header = container.querySelectorAll<HTMLElement>(".pane__header")[1]!;
    fireEvent.click(within(header).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Close pane" }));
    expect(useWorkspace.getState().panes).toHaveLength(1);
    expect(useWorkspace.getState().tabs.map((tab) => tab.id)).toEqual(["a", "b", "c"]);
    expect(useWorkspace.getState().panes[0]!.tabIds).toEqual(["a", "b", "c"]);
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.tabId).toBe("a"));
  });

  it("splits the active tab and focuses its new group", async () => {
    render(<PaneLayout />);
    fireEvent.click(screen.getByRole("button", { name: "Split right" }));
    expect(useWorkspace.getState().panes).toHaveLength(3);
    expect(useWorkspace.getState().panes.find((pane) => pane.id === "first")?.tabIds).toEqual([
      "b",
    ]);
    expect(useWorkspace.getState().activeId).toBe("a");
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.tabId).toBe("a"));
  });

  it("keeps Close tab distinct from closing a group", () => {
    render(<PaneLayout />);
    fireEvent.click(
      within(screen.getByRole("tab", { name: "C" })).getByRole("button", {
        name: "Close tab",
      }),
    );
    expect(useWorkspace.getState().tabs.map((tab) => tab.id)).toEqual(["a", "b"]);
    expect(useWorkspace.getState().panes).toHaveLength(1);
  });

  it("keeps sidebar movement reachable from the group menu when its inner title is omitted", () => {
    const id = "sidebar:hosts";
    useWorkspace.setState({
      tabs: [{ id, kind: "sidebar", title: "Hosts", hostId: null, pinned: false }],
      panes: [{ id: "first", tabIds: [id], activeId: id }],
      activePaneId: "first",
      activeId: id,
      split: null,
      layout: { kind: "pane", paneId: "first" },
    });
    render(<PaneLayout />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: "Move to the left" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to side bar" }));
    expect(useWorkspace.getState().tabs.some((tab) => tab.id === id)).toBe(false);
  });
});
it("does not render tab actions or a tab strip in an empty workspace", () => {
  useWorkspace.setState({
    tabs: [],
    panes: [{ id: "empty", tabIds: [], activeId: null }],
    activePaneId: "empty",
    activeId: null,
    layout: { kind: "pane", paneId: "empty" },
  });
  const { container } = render(<PaneLayout />);
  expect(container.querySelector(".pane__header")).toBeNull();
  expect(screen.queryByRole("tablist")).toBeNull();
  expect(screen.queryByRole("button", { name: "Lock group" })).toBeNull();
  expect(container.querySelector(".pane__body")).toBeTruthy();
});
it("offers floating for an ordinary host-detail tab in the group menu", () => {
  useWorkspace.setState({
    tabs: [{ id: "host:main", kind: "host", title: "Main", hostId: "main", pinned: false }],
    panes: [{ id: "first", tabIds: ["host:main"], activeId: "host:main" }],
    activeId: "host:main",
    layout: { kind: "pane", paneId: "first" },
  });
  render(<PaneLayout />);
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Open as a floating window" }));
  expect(
    useWorkspace.getState().panes.some((p) => p.floating && p.tabIds.includes("host:main")),
  ).toBe(true);
});
