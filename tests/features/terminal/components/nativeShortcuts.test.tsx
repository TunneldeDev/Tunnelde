import "./support";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PanelWorkspace } from "@/components/layout/panels/PanelWorkspace";
import { NativeTerminalView } from "@/features/terminal/components/NativeTerminalPage";
import { terminalPreferenceProjection } from "@/features/terminal/runtime/terminalViewServices";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { createPanelViewState } from "@/lib/panels/state/viewState";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import { useWindowViews } from "@/lib/panels/native/windowViews";
import { movePanelToWindow } from "@/lib/panels/native/windowMoves";
import { useNativeReadModel } from "@/lib/panels/native/useNativeReadModel";
import * as actions from "@/lib/keyboard/actions";
import { keyboard } from "./support";

vi.mock("@/lib/panels/native/windowMoves", () => ({
  movePanelToWindow: vi.fn(async () => {}),
  nativePanelMoveActions: () => [],
}));
vi.mock("@/lib/panels/native/useNativeReadModel", () => ({ useNativeReadModel: vi.fn() }));

afterEach(() => {
  cleanup();
  for (const row of useWindowViews.getState().entries.values()) row.controller.dispose();
  useWindowViews.setState({ entries: new Map() });
});

async function satellite({
  keyboardShortcuts = {},
  platform = "windows",
  moving = false,
  staged = false,
}: {
  keyboardShortcuts?: Record<string, string[]>;
  platform?: string;
  moving?: boolean;
  staged?: boolean;
} = {}) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(
    platform === "windows" ? "Win32" : "Linux x86_64",
  );
  const lease = { panelId: "terminal:s1", windowId: "panel-test", generation: 2 };
  const record = {
    panelId: lease.panelId,
    lease: staged ? undefined : lease,
    key: "view",
    staged,
    moving,
    controller: createPanelViewState(),
  };
  useWindowViews.setState({ entries: new Map([[record.panelId, record]]) });
  const client = {
    windowId: lease.windowId,
    terminals: {
      attach: vi.fn().mockResolvedValue(vi.fn()),
      detach: vi.fn().mockResolvedValue(0),
      write: vi.fn().mockResolvedValue(undefined),
    },
  } as unknown as PanelWindowClient;
  const model = {
    platform,
    language: "en-us",
    appearance: DEFAULT_SETTINGS,
    terminal: {
      session: {
        id: "s1",
        hostId: "h1",
        title: "Shell",
        address: "host:22",
        cols: 80,
        rows: 24,
        connectedAt: 0,
      },
      closed: false,
      disconnecting: false,
      providerSelected: false,
      preferences: terminalPreferenceProjection({
        ...DEFAULT_SETTINGS,
        keyboardShortcuts,
        terminalCommandSuggestions: false,
      }),
    },
  };
  vi.mocked(useNativeReadModel).mockReturnValue(model);
  const main = vi.spyOn(actions, "runWorkbenchCommand").mockReturnValue(true);
  const content = <NativeTerminalView client={client} record={record} presented={vi.fn()} />;
  const view = render(
    <PanelWorkspace
      entries={[
        { id: "tasks", key: "tasks", content: <div /> },
        { id: lease.panelId, key: record.key, title: "Shell", content },
      ]}
    />,
  );
  await waitFor(() => expect(keyboard).toHaveLength(1));
  const input = view.container
    .querySelector(".terminal-surface")!
    .appendChild(document.createElement("textarea"));
  input.focus();
  const xterm = vi.fn((event: KeyboardEvent) => keyboard[0]!(event));
  input.addEventListener("keydown", xterm);
  input.addEventListener("keyup", xterm);
  return { input, main, lease, client, xterm };
}

it("returns the focused Windows satellite terminal to main through its current lease", async () => {
  const { input, main, lease, xterm } = await satellite();
  const close = { key: "w", code: "KeyW", ctrlKey: true };
  expect(fireEvent.keyDown(input, close)).toBe(false);
  expect(fireEvent.keyDown(input, { ...close, repeat: true })).toBe(false);
  expect(xterm).not.toHaveBeenCalled();
  expect(fireEvent.keyUp(input, { key: "w", code: "KeyW" })).toBe(false);
  expect(xterm).toHaveLastReturnedWith(false);
  expect(movePanelToWindow).toHaveBeenCalledExactlyOnceWith(lease.panelId, "main", lease);
  expect(main).not.toHaveBeenCalled();
});

it("uses only the satellite's bindings and visible tab group", async () => {
  const { input, main, xterm } = await satellite({ keyboardShortcuts: { "tab.close": [] } });
  expect(fireEvent.keyDown(input, { key: "w", ctrlKey: true })).toBe(true);
  expect(xterm).toHaveLastReturnedWith(true);
  expect(fireEvent.keyDown(input, { key: "3", ctrlKey: true })).toBe(true);
  expect(fireEvent.keyDown(input, { key: "1", ctrlKey: true })).toBe(false);
  expect(screen.getAllByRole("tab")[0]!.getAttribute("aria-selected")).toBe("true");
  expect(movePanelToWindow).not.toHaveBeenCalled();
  expect(main).not.toHaveBeenCalled();
});

it("gives a local terminal editing command precedence over a Windows tab binding", async () => {
  const { input, client, lease, main } = await satellite({
    keyboardShortcuts: { "terminal.wordLeft": ["Mod+W"] },
  });
  expect(fireEvent.keyDown(input, { key: "w", ctrlKey: true })).toBe(false);
  await waitFor(() =>
    expect(client.terminals.write).toHaveBeenCalledExactlyOnceWith(lease, btoa("\x1bb")),
  );
  expect(movePanelToWindow).not.toHaveBeenCalled();
  expect(main).not.toHaveBeenCalled();
});

it.each([{ moving: true }, { staged: true }, { platform: "linux" }])(
  "does not return an ineligible satellite terminal on Control+W (%j)",
  async (options) => {
    const { input, main } = await satellite(options);
    fireEvent.keyDown(input, { key: "w", ctrlKey: true });
    expect(movePanelToWindow).not.toHaveBeenCalled();
    expect(main).not.toHaveBeenCalled();
  },
);
