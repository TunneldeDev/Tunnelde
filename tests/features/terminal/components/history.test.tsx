import "./support";

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { TerminalPage, TerminalPageView } from "@/features/terminal/components/TerminalPage";
import {
  terminalPreferenceProjection,
  type TerminalViewServices,
} from "@/features/terminal/runtime/terminalViewServices";

import { HistoryPage } from "@/features/history/HistoryPage";
import { encodeBase64 } from "@/lib/text/base64";
import { useSettings } from "@/store/preferences/settings";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

import {
  beginTerminalHandoff,
  resumeTerminalCheckpoints,
} from "@/features/terminal/runtime/terminalCheckpoint";
import { apiMock, inputs, instances, keyboard, pasteGesture } from "./support";

describe("live command history", () => {
  it("refreshes an already mounted history pane only after the terminal command is saved", async () => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, recordTerminalHistory: true } });
    let save!: (entry: { id: number; hostId: string; command: string; executedAt: number }) => void;
    apiMock.historyRecord.mockReturnValueOnce(
      new Promise((resolve) => {
        save = resolve;
      }),
    );
    const view = render(
      <>
        <TerminalPage sessionId="s1" active={false} />
        <HistoryPage sessionId="s1" />
      </>,
    );
    await waitFor(() => expect(inputs).toHaveLength(1));
    await waitFor(() => expect(apiMock.historyList).toHaveBeenCalledTimes(1));
    act(() => inputs[0]!("pwd\r"));
    expect(apiMock.historyRecord).toHaveBeenCalledWith("h1", "pwd");
    expect(apiMock.historyList).toHaveBeenCalledTimes(1);
    const entry = { id: 1, hostId: "h1", command: "pwd", executedAt: Date.now() };
    apiMock.historyList.mockResolvedValue([entry]);
    await act(async () => save(entry));
    await view.findByText("pwd");
    expect(apiMock.historyList).toHaveBeenCalledTimes(2);
    apiMock.historyRecord.mockRejectedValueOnce(new Error("database unavailable"));
    await act(async () => inputs[0]!("ls\r"));
    expect(apiMock.historyList).toHaveBeenCalledTimes(2);
    act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS } }));
    await act(async () => inputs[0]!("whoami\r"));
    expect(apiMock.historyRecord).toHaveBeenCalledTimes(2);
    expect(apiMock.historyList).toHaveBeenCalledTimes(2);
  });
});

it("keeps forwarding out of the terminal toolbar", () => {
  render(<TerminalPage sessionId="s1" active />);
  expect(screen.queryByRole("button", { name: "Port forwarding" })).toBeNull();
});

it("allows per-binding terminal passthrough after accepting a paste", async () => {
  useSettings.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      shortcutRules: { "terminal.paste": { "Mod+V": { priority: 100, propagation: "continue" } } },
    },
  });
  render(<TerminalPage sessionId="s1" active />);
  await waitFor(() => expect(keyboard).toHaveLength(1));
  const event = pasteGesture({ key: "v", ctrlKey: true });
  expect(keyboard[0]!(event)).toBe(true);
  expect(event.defaultPrevented).toBe(false);
  await waitFor(() => expect(instances[0]!.paste).toHaveBeenCalled());
});

it("keeps input frozen while checkpoint rollback cannot reattach, then recovers on retry", async () => {
  const view = render(<TerminalPage sessionId="s1" active={true} />);
  await waitFor(() => expect(apiMock.sshAttach).toHaveBeenCalledOnce());
  // This renderer stub intentionally lacks a real buffer. Preparation fails
  // after detach; the first reattach also fails, exercising retained recovery.
  instances[0]!.write.mockImplementation((_text: string, parsed?: () => void) => parsed?.());
  apiMock.sshAttach.mockRejectedValueOnce(new Error("temporarily unavailable"));
  try {
    await expect(beginTerminalHandoff(["s1"])).rejects.toThrow();
    apiMock.sshWrite.mockClear();
    inputs[0]!("hidden input");
    expect(apiMock.sshWrite).not.toHaveBeenCalled();
    await resumeTerminalCheckpoints();
    inputs[0]!("visible again");
    expect(apiMock.sshWrite).toHaveBeenCalledWith("s1", encodeBase64("visible again"));
  } finally {
    await resumeTerminalCheckpoints();
    view.unmount();
  }
});

function scopedServices(): TerminalViewServices {
  const settings = terminalPreferenceProjection({ ...DEFAULT_SETTINGS, monoFontSize: 19 });
  return {
    native: true,
    session: {
      id: "satellite",
      hostId: "host",
      title: "Scoped PTY",
      address: "example:22",
      cols: 80,
      rows: 24,
      connectedAt: 0,
    },
    disconnecting: false,
    settings: { read: () => settings, subscribe: vi.fn(() => vi.fn()) },
    suggestionHistory: {
      read: vi.fn().mockResolvedValue([]),
      subscribe: vi.fn().mockResolvedValue(vi.fn()),
    },
    io: {
      sshAttach: vi.fn().mockResolvedValue(undefined),
      sshDetach: vi.fn().mockResolvedValue(0),
      sshWrite: vi.fn().mockResolvedValue(undefined),
      sshResize: vi.fn().mockResolvedValue(undefined),
      sshDisconnect: vi.fn().mockResolvedValue(undefined),
      clipboardReadText: vi.fn().mockResolvedValue("scoped clipboard"),
      clipboardPasteTerminal: vi
        .fn()
        .mockResolvedValue({ kind: "text", value: "scoped clipboard" }),
      clipboardWriteText: vi.fn().mockResolvedValue(undefined),
    },
    events: {
      onSshData: vi.fn().mockResolvedValue(vi.fn()),
      onSshClosed: vi.fn().mockResolvedValue(vi.fn()),
    },
    disconnect: vi.fn().mockResolvedValue(undefined),
    openSftp: vi.fn(),
    openHistory: vi.fn(),
    openMonitor: vi.fn(),
    openProcesses: vi.fn(),
    updateFont: vi.fn().mockResolvedValue(undefined),
    recordCommand: vi.fn().mockResolvedValue(undefined),
    copy: vi.fn(),
    dialogOpen: () => false,
    releaseOnFailure: false,
    checkpoints: { take: vi.fn(), register: vi.fn(() => vi.fn()) },
    rendered: vi.fn(),
    failed: vi.fn(),
    Surface: ({ children }) => <>{children}</>,
  };
}

it("keeps Command editing keys local to an isolated terminal's Kitty input route", async () => {
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  try {
    const services = { ...scopedServices(), isolatedShortcuts: true };
    const view = render(<TerminalPageView sessionId="satellite" active services={services} />);
    await waitFor(() => expect(keyboard).toHaveLength(1));
    Object.assign(instances[0]!, { _core: { coreService: { kittyKeyboard: { flags: 15 } } } });
    const host = view.container.querySelector(".terminal-host")!;
    const target = host.appendChild(document.createElement("textarea"));
    const hook = vi.fn((event: KeyboardEvent) => keyboard[0]!(event));
    target.addEventListener("keydown", hook);
    target.addEventListener("keyup", hook);
    expect(
      fireEvent.keyDown(target, {
        key: "Backspace",
        code: "Backspace",
        metaKey: true,
        cancelable: true,
      }),
    ).toBe(false);
    expect(fireEvent.keyUp(target, { key: "Backspace", code: "Backspace", cancelable: true })).toBe(
      false,
    );
    expect(hook.mock.calls.at(-1)?.[0].type).toBe("keyup");
    expect(hook).toHaveLastReturnedWith(false);
    expect(services.io.sshWrite).toHaveBeenCalledExactlyOnceWith("satellite", encodeBase64("\x15"));
  } finally {
    platform.mockRestore();
  }
});

it("keeps input flowing during a live checkpoint and skips a save overtaken by output", async () => {
  const services = scopedServices();
  const view = render(<TerminalPageView sessionId="satellite" active services={services} />);
  await waitFor(() => expect(services.io.sshAttach).toHaveBeenCalledOnce());
  const participant = vi.mocked(services.checkpoints.register).mock.calls[0]![1];
  const saving = participant.snapshot!();
  const parsed = instances[0]!.write.mock.calls.at(-1)![1] as () => void;
  inputs[0]!("typing during snapshot");
  expect(services.io.sshWrite).toHaveBeenCalledWith(
    "satellite",
    encodeBase64("typing during snapshot"),
  );
  expect(services.io.sshDetach).not.toHaveBeenCalled();
  const receive = vi.mocked(services.events.onSshData).mock.calls[0]![0];
  receive({ sessionId: "satellite", sequence: 1, data: encodeBase64("new output") });
  parsed();
  await expect(saving).rejects.toThrow("terminal.checkpointBusy");
  expect(services.io.sshAttach).toHaveBeenCalledOnce();
  view.unmount();
});

it("renders a scoped PTY without reading main session/settings or using main I/O", async () => {
  const services = scopedServices();
  const view = render(<TerminalPageView sessionId="satellite" active services={services} />);
  await waitFor(() => expect(services.io.sshAttach).toHaveBeenCalledWith("satellite"));
  expect(screen.getByText("Scoped PTY")).toBeTruthy();
  expect(instances[0]!.options.fontSize).toBe(19);
  inputs[0]!("owned input");
  expect(services.io.sshWrite).toHaveBeenCalledWith("satellite", encodeBase64("owned input"));
  expect(apiMock.sshWrite).not.toHaveBeenCalled();
  expect(apiMock.sshAttach).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Files" }));
  expect(services.openSftp).toHaveBeenCalledWith(services.session);
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  expect(services.disconnect).toHaveBeenCalledWith("satellite");
  view.unmount();
});

it("reports parser readiness before ownership-gated attach finishes", async () => {
  const services = scopedServices();
  let attached!: () => void;
  vi.mocked(services.io.sshAttach).mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        attached = resolve;
      }),
  );
  const view = render(
    <TerminalPageView sessionId="satellite" active={false} services={services} />,
  );
  await waitFor(() => expect(services.rendered).toHaveBeenCalledOnce());
  expect(services.checkpoints.take).toHaveBeenCalledWith("satellite");
  expect(services.checkpoints.register).toHaveBeenCalledWith(
    "satellite",
    expect.objectContaining({ prepare: expect.any(Function), resume: expect.any(Function) }),
  );
  expect(services.io.sshAttach).toHaveBeenCalledOnce();
  await act(async () => attached());
  view.unmount();
});

it("does not destroy the original PTY on scoped view/lease failure", async () => {
  const services = scopedServices();
  const error = new Error("panel.window.staleOwner");
  vi.mocked(services.io.sshAttach).mockRejectedValue(error);
  const view = render(
    <TerminalPageView sessionId="satellite" active={false} services={services} />,
  );
  await waitFor(() => expect(services.failed).toHaveBeenCalledWith(error));
  inputs[0]!("rejected input");
  expect(services.io.sshWrite).not.toHaveBeenCalled();
  expect(services.io.sshDisconnect).not.toHaveBeenCalled();
  expect(apiMock.sshDisconnect).not.toHaveBeenCalled();
  view.unmount();
});

it("keeps terminal checkpoints and subscriptions document scoped", async () => {
  const services = scopedServices();
  const unregister = vi.fn();
  vi.mocked(services.checkpoints.register).mockReturnValue(unregister);
  const view = render(
    <TerminalPageView sessionId="satellite" active={false} services={services} />,
  );
  await waitFor(() => expect(services.io.sshAttach).toHaveBeenCalledOnce());
  await expect(beginTerminalHandoff(["satellite"])).rejects.toThrow("checkpointBusy");
  view.unmount();
  expect(unregister).toHaveBeenCalledOnce();
});

it("updates only from the injected read-only terminal preferences", async () => {
  const services = scopedServices();
  let value = terminalPreferenceProjection({ ...DEFAULT_SETTINGS, monoFontSize: 19 });
  const listeners = new Set<() => void>();
  services.settings = {
    read: () => value,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const view = render(
    <TerminalPageView sessionId="satellite" active={false} services={services} />,
  );
  await waitFor(() => expect(services.io.sshAttach).toHaveBeenCalledOnce());
  act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, monoFontSize: 30 } }));
  expect(instances[0]!.options.fontSize).toBe(19);
  await act(async () => {
    value = { ...value, monoFontSize: 22, terminalCursorBlink: false };
    for (const listener of listeners) listener();
  });
  expect(instances[0]!.options.fontSize).toBe(22);
  expect(instances[0]!.options.cursorBlink).toBe(false);
  expect(services.io.sshAttach).toHaveBeenCalledOnce();
  view.unmount();
  expect(listeners.size).toBe(0);
});
