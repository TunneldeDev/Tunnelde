import "./support";
import { StrictMode } from "react";
import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { TerminalPage } from "@/features/terminal/components/TerminalPage";

import { useSettings } from "@/store/preferences/settings";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

import { terminalTheme } from "@/features/terminal/runtime/terminalTheme";

import {
  apiMock,
  contextLoss,
  eventMock,
  inputs,
  instances,
  webglInstances,
  webglState,
} from "./support";

describe("terminal lifecycle", () => {
  it("loads GPU rendering after opening the terminal and releases it on unmount", async () => {
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(webglInstances).toHaveLength(1));
    const gpu = webglInstances[0]!;
    const terminal = instances[0]!;
    expect(gpu.activate).toHaveBeenCalledWith(terminal);
    expect(terminal.open.mock.invocationCallOrder[0]).toBeLessThan(
      gpu.activate.mock.invocationCallOrder[0]!,
    );
    expect(terminal.options.allowProposedApi).toBe(true);
    expect(gpu.dispose).not.toHaveBeenCalled();
    view.unmount();
    expect(gpu.dispose).toHaveBeenCalledOnce();
    expect(gpu.unsubscribe).toHaveBeenCalledOnce();
  });

  it("keeps terminal I/O working when WebGL activation fails", async () => {
    webglState.failLoad = true;
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    expect(webglInstances[0]!.dispose).toHaveBeenCalledOnce();
    expect(webglInstances[0]!.unsubscribe).toHaveBeenCalledOnce();
    inputs[0]!("pwd\r");
    expect(apiMock.sshWrite).toHaveBeenCalled();
    await act(async () => {
      eventMock.onSshData.mock.calls[0]![0]({ sessionId: "s1", data: "aGk=" });
    });
    expect(instances[0]!.write.mock.calls[0]![0]).toBe("hi");
    expect(apiMock.sshDisconnect).not.toHaveBeenCalled();
  });

  it("falls back and redraws on context loss without disconnecting or disposing twice", async () => {
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(contextLoss).toHaveLength(1));
    const gpu = webglInstances[0]!;
    const terminal = instances[0]!;
    act(() => vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0](0));
    const refreshes = terminal.refresh.mock.calls.length;
    act(() => contextLoss[0]!());
    act(() => vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0](0));
    expect(gpu.dispose).toHaveBeenCalledOnce();
    expect(gpu.unsubscribe).toHaveBeenCalledOnce();
    expect(terminal.refresh).toHaveBeenCalledTimes(refreshes + 1);
    inputs[0]!("pwd\r");
    expect(apiMock.sshWrite).toHaveBeenCalled();
    expect(apiMock.sshDisconnect).not.toHaveBeenCalled();
    view.unmount();
    act(() => contextLoss[0]!());
    expect(gpu.dispose).toHaveBeenCalledOnce();
    expect(terminal.refresh).toHaveBeenCalledTimes(refreshes + 1);
  });

  it("records terminal input only after an explicit history opt-in", async () => {
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    inputs[0]!("password-response\r");
    expect(apiMock.sshWrite).toHaveBeenCalled();
    expect(apiMock.historyRecord).not.toHaveBeenCalled();
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, recordTerminalHistory: true } }),
    );
    inputs[0]!(" secret-command\r");
    expect(apiMock.historyRecord).not.toHaveBeenCalled();
    inputs[0]!("pwd\r");
    expect(apiMock.historyRecord).toHaveBeenCalledWith("h1", "pwd");
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, recordTerminalHistory: false } }),
    );
    inputs[0]!("another-password\r");
    expect(apiMock.historyRecord).toHaveBeenCalledTimes(1);
  });

  it("uses preferences changed while its first font was loading", async () => {
    let finishFont!: () => void;
    vi.mocked(document.fonts.load).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFont = () => resolve([]);
        }),
    );
    render(<TerminalPage sessionId="s1" active={false} />);
    act(() =>
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
          monoFont: "jetbrains-mono",
          monoFontSize: 18,
          terminalLineHeight: 1.6,
          terminalScrollback: 25_000,
          terminalCursorStyle: "underline",
          terminalRenderer: "dom",
        },
      }),
    );
    await act(async () => finishFont());
    await waitFor(() => expect(instances).toHaveLength(1));
    const terminal = instances[0]!;
    expect(terminal.options.fontFamily).toContain("JetBrains Mono");
    expect(terminal.options.fontSize).toBe(18);
    expect(terminal.options.theme).toEqual(terminalTheme("light"));
    expect(terminal.options.lineHeight).toBe(1.6);
    expect(terminal.options.scrollback).toBe(25_000);
    expect(terminal.options.cursorStyle).toBe("underline");
    expect(terminal.options.allowProposedApi).toBe(true);
    expect(terminal.unicode.activeVersion).toBe("15-graphemes");
    const provider = terminal.unicode.register.mock.calls[1]![0];
    expect(provider.wcwidth("❌".codePointAt(0))).toBe(2);
    expect(provider.wcwidth("中".codePointAt(0))).toBe(2);
    expect(provider.wcwidth("①".codePointAt(0))).toBe(1);
    expect(document.fonts.load).toHaveBeenLastCalledWith('18px "JetBrains Mono"');
    expect(webglInstances).toHaveLength(0);
    expect(terminal.focus).not.toHaveBeenCalled();
  });

  it("unsubscribes registrations that finish after unmount", async () => {
    const unlisten = vi.fn();
    let register!: (unsubscribe: () => void) => void;
    eventMock.onSshData.mockImplementation(
      () =>
        new Promise((resolve) => {
          register = resolve;
        }),
    );
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(instances).toHaveLength(1));
    view.unmount();
    await act(async () => register(unlisten));
    expect(unlisten).toHaveBeenCalledOnce();
    const callback = eventMock.onSshData.mock.calls[0]?.[0];
    callback({ sessionId: "s1", data: "aGk=" });
    expect(instances[0]?.write).not.toHaveBeenCalled();
    expect(apiMock.sshAttach).not.toHaveBeenCalled();
  });

  it("attaches after both listeners and the terminal are ready, retaining the first ANSI bytes", async () => {
    let registerClosed!: (unsubscribe: () => void) => void;
    let finishFont!: () => void;
    eventMock.onSshClosed.mockImplementation(
      () =>
        new Promise((resolve) => {
          registerClosed = resolve;
        }),
    );
    vi.mocked(document.fonts.load).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishFont = () => resolve([]);
        }),
    );
    apiMock.sshAttach.mockImplementation(async () => {
      eventMock.onSshData.mock.calls[0]![0]({ sessionId: "s1", data: "G1szMm1wcm9tcHQbWzBt" });
    });
    render(<TerminalPage sessionId="s1" active={false} />);
    await act(async () => undefined);
    expect(apiMock.sshAttach).not.toHaveBeenCalled();
    await act(async () => registerClosed(vi.fn()));
    expect(apiMock.sshAttach).not.toHaveBeenCalled();
    expect(instances).toHaveLength(0);
    await act(async () => finishFont());
    expect(apiMock.sshAttach).toHaveBeenCalledWith("s1");
    expect(instances[0]!.write.mock.calls[0]![0]).toBe("\x1b[32mprompt\x1b[0m");
  });

  it("cleans up a late successful listener when its peer fails and releases the remote PTY", async () => {
    let register!: (unsubscribe: () => void) => void;
    const unlisten = vi.fn();
    eventMock.onSshData.mockRejectedValue(new Error("listener unavailable"));
    eventMock.onSshClosed.mockImplementation(
      () =>
        new Promise((resolve) => {
          register = resolve;
        }),
    );
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(apiMock.sshDisconnect).toHaveBeenCalledWith("s1"));
    await act(async () => register(unlisten));
    expect(unlisten).toHaveBeenCalledOnce();
    expect(apiMock.sshAttach).not.toHaveBeenCalled();
    expect(instances[0]?.write).toHaveBeenCalled();
  });

  it("handles attach failure visibly and disconnects its PTY", async () => {
    apiMock.sshAttach.mockRejectedValue(new Error("attach unavailable"));
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(apiMock.sshDisconnect).toHaveBeenCalledWith("s1"));
    expect(instances[0]?.write).toHaveBeenCalled();
  });

  it("does not attach the disposed StrictMode setup", async () => {
    render(
      <StrictMode>
        <TerminalPage sessionId="s1" active={false} />
      </StrictMode>,
    );
    await waitFor(() => expect(instances).toHaveLength(1));
    expect(eventMock.onSshData).toHaveBeenCalledTimes(2);
    expect(apiMock.sshAttach).toHaveBeenCalledTimes(1);
    expect(apiMock.sshDisconnect).not.toHaveBeenCalled();
  });
});
