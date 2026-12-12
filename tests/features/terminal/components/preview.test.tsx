import "./support";

import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { TerminalPage } from "@/features/terminal/components/TerminalPage";

import { TerminalPreview } from "@/features/terminal/components/TerminalPreview";

import { useSettings } from "@/store/preferences/settings";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

import { terminalTheme } from "@/features/terminal/runtime/terminalTheme";
import { previewColors } from "@/lib/prefs/colors";

import { apiMock, eventMock, inputs, instances, webglInstances } from "./support";

describe("local terminal preview", () => {
  it("applies live regional previews and cancellation to an existing terminal without reconnecting", async () => {
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        colors: { terminalBackground: "#112233", terminalForeground: "#aabbcc" },
      },
    });
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    const terminal = instances[0]!;
    const initial = terminal.options.theme as Record<string, unknown>;
    const attaches = apiMock.sshAttach.mock.calls.length;
    act(() =>
      previewColors({ colors: { terminalBackground: "#445566", terminalCursor: "#ffaa00" } }),
    );
    expect(terminal.options.theme).toEqual({
      ...initial,
      background: "#445566",
      selectionForeground: "#445566",
      cursorAccent: "#445566",
      cursor: "#ffaa00",
    });
    expect(instances).toHaveLength(1);
    expect(apiMock.sshAttach).toHaveBeenCalledTimes(attaches);
    act(() =>
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
          colors: { terminalBackground: "#778899", terminalForeground: "#abcdef" },
        },
      }),
    );
    expect((terminal.options.theme as Record<string, unknown>).background).toBe("#445566");
    act(() => previewColors(null));
    expect(terminal.options.theme).toEqual(
      terminalTheme("light", { terminalBackground: "#778899", terminalForeground: "#abcdef" }),
    );
    expect(instances).toHaveLength(1);
    expect(apiMock.sshAttach).toHaveBeenCalledTimes(attaches);
    view.unmount();
    const saved = terminal.options.theme;
    act(() => previewColors({ colors: { terminalBackground: "#ffffff" } }));
    expect(terminal.options.theme).toBe(saved);
    previewColors(null);
  });

  it("previews preferences live without creating an SSH session and releases resources", async () => {
    const view = render(<TerminalPreview />);
    await waitFor(() => expect(instances).toHaveLength(1));
    const terminal = instances[0]!;
    expect(terminal.options.disableStdin).toBe(true);
    expect(terminal.unicode.activeVersion).toBe("15-graphemes");
    expect(terminal.write).toHaveBeenCalledWith(expect.stringContaining("user@tunnelde"));
    expect(eventMock.onSshData).not.toHaveBeenCalled();
    expect(apiMock.sshAttach).not.toHaveBeenCalled();
    expect(apiMock.sshWrite).not.toHaveBeenCalled();
    act(() =>
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          terminalCursorStyle: "underline",
          terminalLineHeight: 1.4,
          terminalRenderer: "dom",
          terminalScrollback: 0,
        },
      }),
    );
    expect(terminal.options.cursorStyle).toBe("underline");
    expect(terminal.options.lineHeight).toBe(1.4);
    expect(terminal.options.scrollback).toBe(100);
    expect(webglInstances[0]!.dispose).toHaveBeenCalledOnce();
    expect(instances).toHaveLength(1);
    view.unmount();
    expect(terminal.dispose).toHaveBeenCalledOnce();
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalCursorStyle: "bar" } }),
    );
    expect(terminal.options.cursorStyle).toBe("underline");
    expect(webglInstances[0]!.dispose).toHaveBeenCalledOnce();
  });

  it("does not create a preview when font loading finishes after unmount", async () => {
    let finishFont!: () => void;
    vi.mocked(document.fonts.load).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishFont = () => resolve([]);
        }),
    );
    const view = render(<TerminalPreview />);
    view.unmount();
    await act(async () => finishFont());
    expect(instances).toHaveLength(0);
    expect(webglInstances).toHaveLength(0);
  });
});
