import { bindShortcutProvider, scopedShortcutCandidates } from "@/lib/keyboard/routing";

import { act, fireEvent, render, screen } from "@testing-library/react";

import { beforeEach, describe, expect, it, vi } from "vitest";

// Keep the real pane layout, tab handlers and workspace store. Surrounding
// panels do not participate in workspace drag routing.
vi.mock("@/components/layout/hosts/HostTree", () => ({
  HostTree: () => <input aria-label="Host view search" defaultValue="" />,
}));

vi.mock("@/features/settings/knownHosts/TrustedHostsSidebar", () => ({
  TrustedHostsSidebar: () => <input aria-label="Trusted view search" defaultValue="" />,
}));

vi.mock("@/features/plugins/components/PluginsSidebar", () => ({
  PluginsSidebar: () => <input aria-label="Plugin view search" defaultValue="" />,
}));

vi.mock("@/components/layout/CommandPalette", () => ({
  CommandPalette: () =>
    useQuickAccess((state) => state.query !== null) ? <div data-testid="command-palette" /> : null,
}));

vi.mock("@/components/layout/sidebar/ActivityBar", () => ({ ActivityBar: () => null }));

vi.mock("@/components/layout/panels/RemotePanel", () => ({
  RemotePanel: ({ sessionId }: { sessionId: string }) => (
    <div data-testid="remote-panel">{sessionId}</div>
  ),
}));

vi.mock("@/components/layout/status/StatusBar", () => ({
  StatusBar: () => <footer data-testid="statusbar" />,
}));

vi.mock("@/components/layout/panels/SystemPanel", () => ({
  SystemPanel: () => <div data-testid="system-panel" />,
}));

vi.mock("@/components/ui/overlay/Toast", () => ({ ToastHost: () => null }));

vi.mock("@/components/ui/overlay/ContextMenu", () => ({ ContextMenuHost: () => null }));

vi.mock("@/features/dialogs/DialogHost", () => ({ DialogHost: () => null }));

vi.mock("@/components/layout/panes/TabContent", () => ({
  TabContent: () => null,
  WorkspaceContents: () => null,
}));

import { useQuickAccess } from "@/store/quickAccess";

import { AppShell } from "@/components/layout/AppShell";

import { TAB_MIME } from "@/components/layout/panes/PaneView";

import { clearFilePaneDrag } from "@/lib/session/drag/filePaneDrag";

import { useWorkspace } from "@/store/workspace";

import { useNavigation } from "@/store/workspace/navigation";

import { useDialogs } from "@/store/ui/dialogs";

import { useSettings } from "@/store/preferences/settings";

import * as keyboardActions from "@/lib/keyboard/actions";

import { usePlugins } from "@/store/plugins";

import type { PluginInfo } from "@/lib/api/types";

import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

function rectangle(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

function drag(target: Element, type: "dragover" | "drop", x: number, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const transfer = {
    types: [TAB_MIME],
    getData: (format: string) => (format === TAB_MIME ? "terminal:b" : ""),
    dropEffect: "none",
  };
  Object.defineProperties(event, {
    clientX: { value: x },
    clientY: { value: y },
    dataTransfer: { value: transfer },
  });
  fireEvent(target, event);
  return { event, transfer };
}

function renderWorkspace() {
  const rendered = render(<AppShell />);
  const workspace = rendered.container.querySelector(".workspace")!;
  vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue(rectangle(100, 50, 800, 600));
  const strips = [...workspace.querySelectorAll(".pane__header")];
  const bodies = [...workspace.querySelectorAll(".pane__body")];
  strips.forEach((strip, index) => {
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue(
      rectangle(100 + index * 400, 50, 400, 34),
    );
  });
  bodies.forEach((body, index) => {
    vi.spyOn(body, "getBoundingClientRect").mockReturnValue(
      rectangle(100 + index * 400, 84, 400, 566),
    );
  });
  const first = workspace.querySelector('[data-tab-id="terminal:a"]')!;
  const second = workspace.querySelector('[data-tab-id="terminal:b"]')!;
  vi.spyOn(first, "getBoundingClientRect").mockReturnValue(rectangle(100, 50, 120, 34));
  vi.spyOn(second, "getBoundingClientRect").mockReturnValue(rectangle(220, 50, 120, 34));
  return { workspace, first, bodies };
}

beforeEach(() => {
  clearFilePaneDrag();
  useQuickAccess.setState({ query: null });
  usePlugins.setState({ items: [] });
  useDialogs.getState().close();
  useSettings.setState({ settings: DEFAULT_SETTINGS, update: vi.fn().mockResolvedValue(true) });
  useNavigation.setState({
    activeSidebar: "hosts",
    sidebarVisible: true,
    visitedSidebars: ["hosts"],
  });
  useWorkspace.setState({
    tabs: [
      { id: "terminal:a", kind: "terminal", title: "A", hostId: "a", pinned: false },
      { id: "terminal:b", kind: "terminal", title: "B", hostId: "b", pinned: false },
      { id: "terminal:c", kind: "terminal", title: "C", hostId: "c", pinned: false },
    ],
    panes: [
      { id: "pane-1", tabIds: ["terminal:a", "terminal:b"], activeId: "terminal:a" },
      { id: "pane-2", tabIds: ["terminal:c"], activeId: "terminal:c" },
    ],
    activePaneId: "pane-1",
    activeId: "terminal:a",
    split: "row",
    layout: {
      kind: "split",
      id: "initial-split",
      direction: "row",
      ratio: 0.5,
      first: { kind: "pane", paneId: "pane-1" },
      second: { kind: "pane", paneId: "pane-2" },
    },
  });
});

describe("AppShell side view persistence", () => {
  it("removes the status row live while keeping the workspace mounted", () => {
    const { container } = render(<AppShell />);
    const workspace = container.querySelector(".workspace");
    expect(screen.getByTestId("statusbar")).toBeTruthy();
    act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, showStatusBar: false } }));
    expect(screen.queryByTestId("statusbar")).toBeNull();
    expect(container.querySelector(".app")?.classList.contains("is-statusbar-hidden")).toBe(true);
    expect(container.querySelector(".workspace")).toBe(workspace);
    act(() => useSettings.setState({ settings: DEFAULT_SETTINGS }));
    expect(screen.getByTestId("statusbar")).toBeTruthy();
  });

  it("uses the new font bounds and resets to the application default", () => {
    render(<AppShell />);
    const update = useSettings.getState().update;
    act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, monoFontSize: 31 } }));
    fireEvent.keyDown(window, { key: "+", ctrlKey: true });
    expect(update).toHaveBeenLastCalledWith({ monoFontSize: 32 });
    act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, monoFontSize: 11 } }));
    fireEvent.keyDown(window, { key: "-", ctrlKey: true });
    expect(update).toHaveBeenLastCalledWith({ monoFontSize: 10 });
    fireEvent.keyDown(window, { key: "0", ctrlKey: true });
    expect(update).toHaveBeenLastCalledWith({ monoFontSize: 14 });
  });
  it("lazily mounts side views and retains their DOM state when switching and collapsing", () => {
    const { container } = render(<AppShell />);
    const hosts = screen.getByRole("textbox", { name: "Host view search" });
    fireEvent.change(hosts, { target: { value: "production" } });
    expect(screen.queryByRole("textbox", { name: "Plugin view search" })).toBeNull();
    act(() => useNavigation.getState().selectSidebar("plugins"));
    const plugins = screen.getByRole("textbox", { name: "Plugin view search" });
    fireEvent.change(plugins, { target: { value: "theme" } });
    expect(container.querySelector("#sidebar-hosts")?.hasAttribute("hidden")).toBe(true);
    act(() => useNavigation.getState().selectSidebar("hosts"));
    expect(screen.getByRole("textbox", { name: "Host view search" })).toBe(hosts);
    expect((hosts as HTMLInputElement).value).toBe("production");
    act(() => useNavigation.getState().selectSidebar("plugins"));
    expect(screen.getByRole("textbox", { name: "Plugin view search" })).toBe(plugins);
    expect((plugins as HTMLInputElement).value).toBe("theme");
    const terminal = document.createElement("div");
    terminal.className = "terminal-host";
    container.appendChild(terminal);
    fireEvent.keyDown(terminal, { key: "b", ctrlKey: true });
    expect(useNavigation.getState().sidebarVisible).toBe(true);
    terminal.remove();
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(useNavigation.getState().sidebarVisible).toBe(false);
    expect(container.querySelector("#sidebar-plugins")?.hasAttribute("hidden")).toBe(true);
    expect(container.querySelector('[aria-label="Sidebar width"]')).toBeNull();
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(screen.getByRole("textbox", { name: "Plugin view search" })).toBe(plugins);
    expect((plugins as HTMLInputElement).value).toBe("theme");
  });
});

describe("AppShell workspace drag routing", () => {
  it("lets a tab strip reorder tabs even where it overlaps the root edge zone", () => {
    const { first } = renderWorkspace();
    const label = first.querySelector(".td-tab__label")!;
    // This point is within both the workspace's left/top edge regions.
    const over = drag(label, "dragover", 120, 65);
    expect(over.event.defaultPrevented).toBe(true);
    expect(over.transfer.dropEffect).toBe("move");
    expect(first.classList.contains("is-drop-before")).toBe(true);
    const strip = first.closest(".pane__tabs")!;
    expect(strip.classList.contains("is-drop-end")).toBe(false);
    drag(label, "drop", 120, 65);
    expect(useWorkspace.getState().panes).toHaveLength(2);
    expect(useWorkspace.getState().panes[0]?.tabIds).toEqual(["terminal:b", "terminal:a"]);
    expect(useWorkspace.getState().layout).toMatchObject({
      id: "initial-split",
      direction: "row",
    });
  });

  it("shows an end-of-strip insertion line when the pointer is past the last tab", () => {
    const { workspace } = renderWorkspace();
    const firstStrip = workspace.querySelector(".pane__tabs")!;
    const tabs = [...firstStrip.querySelectorAll<HTMLElement>("[data-tab-id]")];
    const last = tabs.at(-1)!;
    vi.spyOn(last, "getBoundingClientRect").mockReturnValue(rectangle(220, 50, 120, 34));
    const over = drag(last, "dragover", 390, 65);
    expect(over.event.defaultPrevented).toBe(true);
    expect(firstStrip.classList.contains("is-drop-end")).toBe(true);
    expect(firstStrip.querySelector(".td-tab.is-drop-before")).toBeNull();
  });

  it("captures a workspace edge drop to split the entire layout", () => {
    const { bodies } = renderWorkspace();
    const target = bodies[1]!;
    const over = drag(target, "dragover", 700, 100);
    expect(over.event.defaultPrevented).toBe(true);
    expect(over.transfer.dropEffect).toBe("move");
    drag(target, "drop", 700, 100);
    const state = useWorkspace.getState();
    const newPane = state.panes.find((pane) => pane.tabIds.includes("terminal:b"))!;
    expect(state.panes).toHaveLength(3);
    expect(state.layout).toMatchObject({
      kind: "split",
      direction: "column",
      first: { kind: "pane", paneId: newPane.id },
      second: { kind: "split", id: "initial-split", direction: "row" },
    });
  });

  it("leaves a pane's center drop to that pane without creating a root split", () => {
    const { bodies } = renderWorkspace();
    const target = bodies[1]!;
    const over = drag(target, "dragover", 700, 350);
    expect(over.event.defaultPrevented).toBe(true);
    drag(target, "drop", 700, 350);
    const state = useWorkspace.getState();
    expect(state.panes).toHaveLength(2);
    expect(state.panes.find((pane) => pane.id === "pane-1")?.tabIds).toEqual(["terminal:a"]);
    expect(state.panes.find((pane) => pane.id === "pane-2")?.tabIds).toEqual([
      "terminal:c",
      "terminal:b",
    ]);
    expect(state.layout).toMatchObject({ id: "initial-split", direction: "row" });
  });
});

describe("advanced cross-scope shortcut rules", () => {
  it.each(["continue", "block"] as const)(
    "applies plugin priority and %s to local handlers and raw input",
    (propagation) => {
      usePlugins.setState({
        items: [
          {
            id: "test",
            name: "Test",
            runtime: "node",
            views: [],
            commands: [{ id: "run", title: "Run", keybindings: ["Mod+F"] }],
          } as unknown as PluginInfo,
        ],
      });
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          shortcutRules: {
            "plugin.c.4.test.run": { "Mod+F": { priority: 500, propagation } },
            "files.filter": { "Mod+F": { priority: 100, propagation: "continue" } },
          },
        },
      });
      const run = vi.spyOn(keyboardActions, "runWorkbenchCommand").mockReturnValue(true);
      const { container } = render(<AppShell />);
      const element = document.createElement("div");
      element.className = "sftp-pane";
      container.append(element);
      const local = vi.fn(() => true),
        raw = vi.fn();
      const unbind = bindShortcutProvider(element, (event) =>
        scopedShortcutCandidates(event, ["files.filter"], local),
      );
      element.addEventListener("keydown", raw);
      fireEvent.keyDown(element, { key: "f", ctrlKey: true });
      expect(run).toHaveBeenCalledExactlyOnceWith("plugin.c.4.test.run");
      expect(local).toHaveBeenCalledTimes(propagation === "block" ? 0 : 1);
      expect(raw).toHaveBeenCalledTimes(propagation === "block" ? 0 : 1);
      unbind();
      run.mockRestore();
    },
  );
});

it("allows explicit workbench rules to override automatic shell ownership", () => {
  useSettings.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      shortcutRules: { "sidebar.toggle": { "Mod+B": { priority: 500, propagation: "block" } } },
    },
  });
  const { container } = render(<AppShell />);
  const host = document.createElement("div");
  host.className = "terminal-host";
  container.append(host);
  const raw = vi.fn();
  host.addEventListener("keydown", raw);
  fireEvent.keyDown(host, { key: "b", ctrlKey: true });
  expect(useNavigation.getState().sidebarVisible).toBe(false);
  expect(raw).not.toHaveBeenCalled();
});
