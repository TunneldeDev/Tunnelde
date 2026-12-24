import { bindShortcutProvider, scopedShortcutCandidates } from "@/lib/keyboard/routing";

import { act, fireEvent, render, screen } from "@testing-library/react";

import { Profiler } from "react";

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

import {
  beginFilePaneDrag,
  clearFilePaneDrag,
  FILE_PANE_MIME,
} from "@/lib/session/drag/filePaneDrag";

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

describe("detached file panels at workspace edges", () => {
  it.each([
    { x: 110, y: 300, direction: "row", position: "first", fraction: 240 / 796 },
    { x: 890, y: 300, direction: "row", position: "second", fraction: 240 / 796 },
    { x: 500, y: 90, direction: "column", position: "first", fraction: 180 / 596 },
    { x: 500, y: 640, direction: "column", position: "second", fraction: 180 / 596 },
  ])("docks at $position/$direction with the original file-panel size", (test) => {
    const { workspace, bodies } = renderWorkspace();
    const onMoved = vi.fn();
    const token = beginFilePaneDrag(
      { source: { kind: "local" }, path: "C:\\work", ownerSessionId: "s1" },
      "This computer",
      onMoved,
      { width: 240, height: 180 },
    );
    const transfer = {
      types: [FILE_PANE_MIME],
      getData: (format: string) => (format === FILE_PANE_MIME ? token : ""),
      dropEffect: "none",
    };
    const send = (type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        clientX: { value: test.x },
        clientY: { value: test.y },
        dataTransfer: { value: transfer },
      });
      fireEvent(bodies[0]!, event);
      return event;
    };
    expect(send("dragover").defaultPrevented).toBe(true);
    expect(useWorkspace.getState().tabs).toHaveLength(3);
    expect(send("drop").defaultPrevented).toBe(true);
    const state = useWorkspace.getState();
    expect(state.tabs).toHaveLength(4);
    expect(state.layout.kind).toBe("split");
    if (state.layout.kind !== "split") throw new Error("Expected root split");
    expect(state.layout.direction).toBe(test.direction);
    const leaf = test.position === "first" ? state.layout.first : state.layout.second;
    expect(leaf.kind).toBe("pane");
    if (leaf.kind !== "pane") throw new Error("Expected file pane");
    const owner = state.panes.find((pane) => pane.id === leaf.paneId)!;
    expect(state.tabs.find((tab) => tab.id === owner.activeId)?.filePane?.path).toBe("C:\\work");
    expect(test.position === "first" ? state.layout.ratio : 1 - state.layout.ratio).toBeCloseTo(
      test.fraction,
    );
    expect(onMoved).toHaveBeenCalledOnce();
    expect(workspace.querySelectorAll(".pane")).toHaveLength(3);
  });
});

it("does not mount the retired inspector even with a saved right-panel preference", () => {
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, rightPanel: true } });
  const { container } = render(<AppShell />);
  expect(screen.queryByTestId("remote-panel")).toBeNull();
  expect(screen.queryByTestId("system-panel")).toBeNull();
  expect(screen.queryByRole("separator", { name: "Panel width" })).toBeNull();
  expect(container.querySelector(".app.has-panel")).toBeNull();
});

describe("workbench side widths", () => {
  it.each(["Sidebar width"])(
    "previews %s without rerendering the shell and persists only on release",
    (label) => {
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, rightPanel: true } });
      const onRender = vi.fn();
      const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(42);
      const view = render(
        <Profiler id="workbench" onRender={onRender}>
          <AppShell />
        </Profiler>,
      );
      const handle = screen.getByRole("separator", { name: label });
      const property = label === "Sidebar width" ? "--td-sidebar-w" : "--td-panel-w";
      const app = view.container.querySelector<HTMLElement>(".app")!;
      const before = app.style.getPropertyValue(property);
      const commits = onRender.mock.calls.length;
      const pointer = (type: string, x: number) => {
        const event = new MouseEvent(type, {
          bubbles: true,
          clientX: x,
          buttons: type === "pointerup" ? 0 : 1,
        });
        Object.defineProperty(event, "pointerId", { value: 1 });
        fireEvent(type === "pointerdown" ? handle : window, event);
      };
      pointer("pointerdown", 500);
      pointer("pointermove", 530);
      act(() => frame.mock.calls[0]![0](0));
      expect(app.style.getPropertyValue(property)).not.toBe(before);
      expect(onRender).toHaveBeenCalledTimes(commits);
      expect(useSettings.getState().update).not.toHaveBeenCalled();
      pointer("pointerup", 540);
      expect(useSettings.getState().update).toHaveBeenCalledExactlyOnceWith(
        label === "Sidebar width"
          ? { sidebarWidth: DEFAULT_SETTINGS.sidebarWidth + 40 }
          : { rightPanelWidth: DEFAULT_SETTINGS.rightPanelWidth - 40 },
      );
    },
  );
});

describe("scoped plugin shortcut conflicts", () => {
  const plugin = (binding: string) =>
    ({
      id: "test",
      name: "Test",
      runtime: "node",
      views: [],
      commands: [{ id: "run", title: "Run", keybindings: [binding] }],
    }) as unknown as PluginInfo;

  it.each([
    { scope: "sftp-pane", binding: "Mod+F", key: "f" },
    { scope: "terminal-host", binding: "Mod+Shift+C", key: "C", shiftKey: true },
  ])(
    "runs a plugin once and retains the $scope handler",
    async ({ scope, binding, key, shiftKey }) => {
      usePlugins.setState({ items: [plugin(binding)] });
      const run = vi.spyOn(keyboardActions, "runWorkbenchCommand").mockReturnValue(true);
      const { container } = render(<AppShell />);
      const local = document.createElement("div");
      local.className = scope;
      local.tabIndex = 0;
      container.append(local);
      const handler = vi.fn((event: Event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      const unbind = bindShortcutProvider(local, (event) =>
        scopedShortcutCandidates(
          event,
          [scope === "sftp-pane" ? "files.filter" : "terminal.copy"],
          () => {
            handler(new Event("accepted"));
            return true;
          },
        ),
      );
      fireEvent.keyDown(local, { key, ctrlKey: true, shiftKey });
      await act(async () => {});
      expect(handler).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledWith("plugin.c.4.test.run");
      unbind();
      run.mockRestore();
    },
  );

  it("routes a plugin shortcut from the terminal even without a terminal command conflict", () => {
    usePlugins.setState({ items: [plugin("Mod+Shift+J")] });
    const run = vi.spyOn(keyboardActions, "runWorkbenchCommand").mockReturnValue(true);
    const { container } = render(<AppShell />);
    const host = document.createElement("div");
    host.className = "terminal-host";
    const input = document.createElement("textarea");
    host.append(input);
    container.append(host);
    const terminalHandler = vi.fn();
    input.addEventListener("keydown", terminalHandler);
    fireEvent.keyDown(input, { key: "J", ctrlKey: true, shiftKey: true });
    expect(run).toHaveBeenCalledExactlyOnceWith("plugin.c.4.test.run");
    expect(terminalHandler).not.toHaveBeenCalled();
    run.mockRestore();
  });
});

describe("AppShell terminal shortcut ownership", () => {
  function terminal() {
    const { container } = render(<AppShell />);
    const host = document.createElement("div");
    host.className = "terminal-host";
    const input = document.createElement("textarea");
    host.append(input);
    container.append(host);
    return input;
  }

  it.each([
    { key: ",", ctrlKey: true },
    { key: "，", code: "Comma", ctrlKey: true },
    { key: "，", code: "Comma", metaKey: true },
    { key: "Process", code: "Comma", ctrlKey: true, isComposing: true },
  ])("opens settings before xterm receives the comma shortcut (%j)", (options) => {
    const input = terminal();
    const xterm = vi.fn();
    input.addEventListener("keydown", xterm);
    fireEvent.keyDown(input, options);
    expect(useWorkspace.getState().tabs.some((tab) => tab.kind === "settings")).toBe(true);
    expect(xterm).not.toHaveBeenCalled();
  });

  it("opens settings from a normal input while preserving typing and editing shortcuts", () => {
    const { container } = render(<AppShell />);
    const input = document.createElement("input");
    container.append(input);
    fireEvent.keyDown(input, { key: "n", ctrlKey: true });
    expect(useDialogs.getState().dialog.kind).toBe("none");
    fireEvent.keyDown(input, { key: "，", code: "Comma", ctrlKey: true });
    expect(useWorkspace.getState().tabs.some((tab) => tab.kind === "settings")).toBe(true);
  });

  it("uses customized global shortcuts immediately and disables the previous default", () => {
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, keyboardShortcuts: { "page.settings": ["Mod+Shift+Y"] } },
    });
    const input = terminal();
    fireEvent.keyDown(input, { key: ",", ctrlKey: true });
    expect(useWorkspace.getState().tabs.some((tab) => tab.kind === "settings")).toBe(false);
    fireEvent.keyDown(input, { key: "Y", ctrlKey: true, shiftKey: true });
    expect(useWorkspace.getState().tabs.some((tab) => tab.kind === "settings")).toBe(true);
  });

  it("passes shell editing, tmux, SIGQUIT, remote control chords and AltGr through", () => {
    const input = terminal();
    const keys: KeyboardEventInit[] = [
      ...["k", "n", "b", "w", "\\", "1", "2"].map((key) => ({ key })),
      { key: "K", shiftKey: true },
      { key: "|", shiftKey: true },
      { key: "n", altKey: true },
      { key: "1", altKey: true },
    ];
    for (const key of keys) {
      const event = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        ...key,
      });
      fireEvent(input, event);
      expect(event.defaultPrevented, `Ctrl chord ${key.key}`).toBe(false);
    }
    expect(useWorkspace.getState().tabs).toHaveLength(3);
    expect(useWorkspace.getState().panes).toHaveLength(2);
    expect(useNavigation.getState().sidebarVisible).toBe(true);
    expect(useDialogs.getState().dialog.kind).toBe("none");
    expect(screen.queryByTestId("command-palette")).toBeNull();
  });

  it("keeps deliberate workspace commands available from the terminal", () => {
    const input = terminal();
    fireEvent.keyDown(input, { key: "Tab", ctrlKey: true });
    expect(useWorkspace.getState().activeId).toBe("terminal:b");
    fireEvent.keyDown(input, { key: "Tab", ctrlKey: true, shiftKey: true });
    expect(useWorkspace.getState().activeId).toBe("terminal:a");
    fireEvent.keyDown(input, { key: "+", ctrlKey: true });
    expect(useSettings.getState().update).toHaveBeenCalledWith({ monoFontSize: 15 });
    fireEvent.keyDown(input, { key: "N", ctrlKey: true, shiftKey: true });
    expect(useWorkspace.getState().tabs.some((tab) => tab.hostEdit)).toBe(true);
    act(() => useWorkspace.getState().close(useWorkspace.getState().activeId!));
    fireEvent.keyDown(input, { key: "W", ctrlKey: true, shiftKey: true });
    expect(useWorkspace.getState().panes).toHaveLength(1);
    fireEvent.keyDown(input, { key: "P", ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId("command-palette")).toBeTruthy();
  });

  it("routes workspace keys before xterm target capture while shell keys reach it", () => {
    const input = terminal();
    const xtermKey = vi.fn();
    input.addEventListener("keydown", xtermKey, true);
    for (const key of ["k", "n", "\\"]) {
      fireEvent.keyDown(input, { key, ctrlKey: true });
    }
    expect(xtermKey).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId("command-palette")).toBeNull();

    for (const key of ["+", "-", "0"]) {
      fireEvent.keyDown(input, { key, ctrlKey: true });
    }
    expect(useSettings.getState().update).toHaveBeenCalledTimes(2);
    expect(xtermKey).toHaveBeenCalledTimes(3);

    fireEvent.keyDown(input, { key: "P", ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId("command-palette")).toBeTruthy();
    expect(xtermKey).toHaveBeenCalledTimes(3);
  });

  it("keeps macOS Command workspace bindings while Control remains available to SSH", () => {
    const input = terminal();
    fireEvent.keyDown(input, { key: "b", metaKey: true });
    expect(useNavigation.getState().sidebarVisible).toBe(false);
    fireEvent.keyDown(input, { key: "w", metaKey: true });
    expect(useWorkspace.getState().tabs.map((tab) => tab.id)).not.toContain("terminal:a");
    fireEvent.keyDown(input, { key: "k", metaKey: true });
    expect(screen.getByTestId("command-palette")).toBeTruthy();
  });
});
