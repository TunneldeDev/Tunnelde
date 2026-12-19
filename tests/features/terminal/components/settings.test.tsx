import "./support";

import { readStylesheet } from "../../../support/readStylesheet";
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
  fitTerminal,
  inputs,
  instances,
  webglInstances,
} from "./support";

describe("live terminal settings", () => {
  it("preserves renderer options across equal preference snapshots and unrelated settings changes", async () => {
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    const terminal = instances[0]!;
    const themeChanged = vi.fn();
    const extensionsChanged = vi.fn();
    let theme = terminal.options.theme;
    let extensions = terminal.options.vtExtensions;
    Object.defineProperties(terminal.options, {
      theme: {
        get: () => theme,
        set: (value) => {
          theme = value;
          themeChanged(value);
        },
      },
      vtExtensions: {
        get: () => extensions,
        set: (value) => {
          extensions = value;
          extensionsChanged(value);
        },
      },
    });
    act(() => useSettings.setState({ settings: structuredClone(DEFAULT_SETTINGS) }));
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, recordTerminalHistory: true } }),
    );
    expect(themeChanged).not.toHaveBeenCalled();
    expect(extensionsChanged).not.toHaveBeenCalled();
    expect(webglInstances).toHaveLength(1);
    act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, theme: "light" } }));
    expect(themeChanged).toHaveBeenCalledExactlyOnceWith(terminalTheme("light"));
    expect(extensionsChanged).not.toHaveBeenCalled();
    act(() =>
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
          colors: { terminalForeground: "#123456" },
        },
      }),
    );
    expect(themeChanged).toHaveBeenCalledTimes(2);
    expect(terminal.options.theme).toMatchObject({ foreground: "#123456" });
    expect(instances).toHaveLength(1);
  });

  it("waits for the requested glyphs and rejects a font load that finishes after a newer choice", async () => {
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    const terminal = instances[0]!;
    const loads: Array<() => void> = [];
    vi.mocked(document.fonts.load).mockImplementation(
      () =>
        new Promise((resolve) => {
          loads.push(() => resolve([]));
        }),
    );
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, monoFont: "jetbrains-mono" } }),
    );
    expect(terminal.options.fontFamily).toContain("Fira Code");
    act(() =>
      useSettings.setState({
        settings: { ...DEFAULT_SETTINGS, monoFont: "plex-mono", monoFontSize: 19 },
      }),
    );
    expect(loads).toHaveLength(2);
    await act(async () => loads[1]!());
    expect(terminal.options.fontFamily).toContain("IBM Plex Mono");
    expect(terminal.options.fontSize).toBe(19);
    await act(async () => loads[0]!());
    expect(terminal.options.fontFamily).toContain("IBM Plex Mono");
    expect(terminal.options.fontSize).toBe(19);
    expect(instances).toHaveLength(1);
  });

  it("fits the terminal grid in the resize notification before paint", async () => {
    let resize!: () => void;
    let width = 640;
    let height = 384;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(notify: ResizeObserverCallback) {
          resize = () => notify([], this);
        }
        observe(element: Element) {
          Object.defineProperties(element, {
            clientWidth: { get: () => width },
            clientHeight: { get: () => height },
          });
        }
        unobserve() {}
        disconnect() {}
      },
    );
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    const terminal = instances[0]!;
    fitTerminal.mockImplementation(() => {
      terminal.cols = width / 8;
      terminal.rows = height / 16;
    });
    vi.mocked(requestAnimationFrame).mockClear();
    apiMock.sshResize.mockClear();
    width = 320;
    height = 352;
    resize();
    // Inspect state in the same task; flushing another animation frame would
    // hide the mismatch between the resized header and the previous grid.
    expect([terminal.cols, terminal.rows]).toEqual([40, 22]);
    expect(apiMock.sshResize).toHaveBeenCalledWith("s1", 40, 22);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expect(apiMock.sshAttach).toHaveBeenCalledTimes(1);
    resize();
    expect(apiMock.sshResize).toHaveBeenCalledTimes(1);

    width = 0; // An inactive/hidden pane has no new grid geometry.
    resize();
    expect([terminal.cols, terminal.rows]).toEqual([40, 22]);
    expect(apiMock.sshResize).toHaveBeenCalledTimes(1);
    expect(terminal.dispose).not.toHaveBeenCalled();
  });

  it("does not let xterm's previous intrinsic width delay the page header reflow", () => {
    // JSDOM does not calculate intrinsic sizing, so guard the ownership
    // boundary that keeps xterm's stale grid width out of the page's min-content
    // calculation. The browser resize checks exercise the resulting geometry.
    const style = document.createElement("style");
    style.textContent = readStylesheet("src/styles/app.css");
    document.head.append(style);
    try {
      const { container } = render(<TerminalPage sessionId="s1" active={false} />);
      const page = container.querySelector<HTMLElement>(".terminal-page")!;
      const surface = container.querySelector<HTMLElement>(".terminal-surface")!;
      expect(getComputedStyle(page).display).toBe("flex");
      expect(getComputedStyle(page).minWidth).toBe("0");
      expect(getComputedStyle(surface).width).toBe("100%");
      expect(getComputedStyle(surface).minWidth).toBe("0");
      expect(getComputedStyle(surface).contain).toBe("inline-size");
    } finally {
      style.remove();
    }
  });

  it("coalesces font metrics and renderer layout work into a frame and cancels it on unmount", async () => {
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    act(() => vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0](0));
    vi.mocked(requestAnimationFrame).mockClear();
    const terminal = instances[0]!;
    const refreshes = terminal.refresh.mock.calls.length;
    act(() => {
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalLineHeight: 1.3 } });
      useSettings.setState({
        settings: { ...DEFAULT_SETTINGS, terminalLineHeight: 1.5, terminalRenderer: "dom" },
      });
    });
    expect(requestAnimationFrame).toHaveBeenCalledOnce();
    expect(terminal.refresh).toHaveBeenCalledTimes(refreshes);
    const redraw = vi.mocked(requestAnimationFrame).mock.calls[0]![0];
    view.unmount();
    expect(cancelAnimationFrame).toHaveBeenCalled();
    act(() => redraw(0));
    expect(terminal.refresh).toHaveBeenCalledTimes(refreshes);
  });

  it("updates appearance and behavior in place while preserving output and the SSH session", async () => {
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    const terminal = instances[0]!;
    await act(async () => {
      eventMock.onSshData.mock.calls[0]![0]({ sessionId: "s1", data: "YmVmb3Jl" });
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          terminalScrollback: 50_000,
          terminalLineHeight: 1.5,
          terminalCursorStyle: "bar",
          terminalCursorBlink: false,
          terminalInactiveCursorStyle: "none",
          terminalScrollSensitivity: 3,
          terminalSmoothScrolling: true,
          terminalScrollOnInput: false,
          motion: "full",
          theme: "light",
          monoFont: "jetbrains-mono",
          monoFontSize: 17,
        },
      });
      eventMock.onSshData.mock.calls[0]![0]({ sessionId: "s1", data: "YWZ0ZXI=" });
    });
    expect(terminal.options).toMatchObject({
      scrollback: 50_000,
      lineHeight: 1.5,
      cursorStyle: "bar",
      cursorBlink: false,
      cursorInactiveStyle: "none",
      scrollSensitivity: 3,
      smoothScrollDuration: 100,
      scrollOnUserInput: false,
      fontSize: 17,
      theme: terminalTheme("light"),
    });
    expect(terminal.options.fontFamily).toContain("JetBrains Mono");
    expect(terminal.write.mock.calls.map(([chunk]) => chunk)).toEqual(["before", "after"]);
    expect(instances).toHaveLength(1);
    expect(terminal.dispose).not.toHaveBeenCalled();
    expect(apiMock.sshAttach).toHaveBeenCalledTimes(1);
    expect(apiMock.sshDisconnect).not.toHaveBeenCalled();
  });

  it("switches renderers without reconnecting, and retries a failed GPU only after a deliberate switch", async () => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalRenderer: "dom" } });
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    expect(webglInstances).toHaveLength(0);
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalRenderer: "auto" } }),
    );
    expect(webglInstances).toHaveLength(1);
    const first = webglInstances[0]!;
    act(() => contextLoss[0]!());
    expect(first.dispose).toHaveBeenCalledOnce();
    act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalLineHeight: 1.4 } }));
    expect(webglInstances).toHaveLength(1);
    act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalRenderer: "dom" } }));
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalRenderer: "auto" } }),
    );
    expect(webglInstances).toHaveLength(2);
    expect(first.dispose).toHaveBeenCalledOnce();
    expect(instances).toHaveLength(1);
    expect(apiMock.sshAttach).toHaveBeenCalledTimes(1);
    expect(apiMock.sshDisconnect).not.toHaveBeenCalled();
    view.unmount();
    expect(webglInstances[1]!.dispose).toHaveBeenCalledOnce();
  });

  it("releases the GPU in lightweight mode and restores the saved renderer without reconnecting", async () => {
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    expect(webglInstances).toHaveLength(1);
    act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, lightweightMode: true } }));
    expect(webglInstances[0]!.dispose).toHaveBeenCalledOnce();
    expect(useSettings.getState().settings.terminalRenderer).toBe("auto");
    act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, lightweightMode: false } }));
    expect(webglInstances).toHaveLength(2);
    expect(instances).toHaveLength(1);
    expect(apiMock.sshAttach).toHaveBeenCalledTimes(1);
    expect(apiMock.sshDisconnect).not.toHaveBeenCalled();
    view.unmount();
  });

  it("follows OS reduced motion live and honors explicit motion overrides", async () => {
    let changed!: () => void;
    const motion = {
      matches: false,
      addEventListener: vi.fn((_event: string, callback: () => void) => {
        changed = callback;
      }),
      removeEventListener: vi.fn(),
    };
    const light = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.mocked(matchMedia).mockImplementation(
      (query) => (query.includes("reduced-motion") ? motion : light) as unknown as MediaQueryList,
    );
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalSmoothScrolling: true } });
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    expect(instances[0]!.options.smoothScrollDuration).toBe(100);
    act(() => {
      motion.matches = true;
      changed();
    });
    expect(instances[0]!.options.smoothScrollDuration).toBe(0);
    act(() =>
      useSettings.setState({
        settings: { ...DEFAULT_SETTINGS, terminalSmoothScrolling: true, motion: "full" },
      }),
    );
    expect(instances[0]!.options.smoothScrollDuration).toBe(100);
    act(() =>
      useSettings.setState({
        settings: { ...DEFAULT_SETTINGS, terminalSmoothScrolling: true, motion: "reduced" },
      }),
    );
    expect(instances[0]!.options.smoothScrollDuration).toBe(0);
    view.unmount();
    expect(motion.removeEventListener).toHaveBeenCalledWith("change", changed);
  });
});
