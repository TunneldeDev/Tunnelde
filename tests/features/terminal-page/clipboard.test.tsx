import "./support";

import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { TerminalPage } from "@/features/terminal/TerminalPage";

import { encodeBase64 } from "@/lib/text/base64";
import { useSettings } from "@/store/settings";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

import { useContextMenu } from "@/store/contextMenu";

import {
  apiMock,
  copyMock,
  eventMock,
  instances,
  keyboard,
  oscHandlers,
  selections,
} from "./support";

describe("terminal clipboard", () => {
  it("forwards copy shortcuts to mouse-aware TUIs when their selection is not owned by xterm", async () => {
    render(<TerminalPage sessionId="s1" active />);
    await waitFor(() => expect(keyboard).toHaveLength(1));
    const terminal = instances[0]!;
    terminal.modes.mouseTrackingMode = "drag";
    const copy = () =>
      new KeyboardEvent("keydown", { key: "c", ctrlKey: true, shiftKey: true, cancelable: true });
    expect(keyboard[0]!(copy())).toBe(true);
    expect(copyMock).not.toHaveBeenCalled();
    terminal.hasSelection.mockReturnValue(true);
    expect(keyboard[0]!(copy())).toBe(false);
    expect(copyMock).toHaveBeenCalledWith("selected text");
  });

  it("copies the captured selection even if a TUI redraw clears it before the debounce", async () => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalCopyOnSelect: true } });
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(selections).toHaveLength(2));
    vi.useFakeTimers();
    const terminal = instances[0]!;
    terminal.hasSelection.mockReturnValue(true);
    terminal.getSelection.mockReturnValue("selected before redraw");
    act(() => selections[0]!());
    terminal.hasSelection.mockReturnValue(false);
    terminal.getSelection.mockReturnValue("");
    act(() => {
      selections[0]!();
      vi.advanceTimersByTime(150);
    });
    expect(apiMock.clipboardWriteText).toHaveBeenCalledWith("selected before redraw");
    expect(terminal.focus).not.toHaveBeenCalled();
  });

  it("accepts application OSC 52 independently of xterm copy-on-select and supports opting out", async () => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalCopyOnSelect: false } });
    const view = render(<TerminalPage sessionId="s1" active />);
    await waitFor(() => expect(oscHandlers).toHaveLength(1));
    const surface = view.container.querySelector(".terminal-surface")!;
    const data = `c;${encodeBase64("Pi 中文 selection 👩‍💻")}`;
    oscHandlers[0]!(data);
    expect(apiMock.clipboardWriteText).not.toHaveBeenCalled();
    fireEvent.mouseDown(surface, { button: 0 });
    fireEvent.mouseUp(surface, { button: 0 });
    oscHandlers[0]!("c;?");
    expect(apiMock.clipboardReadText).not.toHaveBeenCalled();
    oscHandlers[0]!(data);
    expect(apiMock.clipboardWriteText).toHaveBeenCalledWith("Pi 中文 selection 👩‍💻");
    oscHandlers[0]!(data);
    expect(apiMock.clipboardWriteText).toHaveBeenCalledOnce();
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, terminalApplicationClipboard: false },
    });
    fireEvent.mouseDown(surface, { button: 0 });
    fireEvent.mouseUp(surface, { button: 0 });
    oscHandlers[0]!(data);
    expect(apiMock.clipboardWriteText).toHaveBeenCalledOnce();
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS } });
    view.rerender(<TerminalPage sessionId="s1" active={false} />);
    fireEvent.mouseDown(surface, { button: 0 });
    fireEvent.mouseUp(surface, { button: 0 });
    oscHandlers[0]!(data);
    expect(apiMock.clipboardWriteText).toHaveBeenCalledOnce();
    view.unmount();
    oscHandlers[0]!(data);
    expect(apiMock.clipboardWriteText).toHaveBeenCalledOnce();
  });

  it("debounces copy-on-select without stealing focus, and honors disabling and cleanup", async () => {
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(selections).toHaveLength(2));
    vi.useFakeTimers();
    const terminal = instances[0]!;
    terminal.hasSelection.mockReturnValue(true);
    act(() => {
      selections[0]!();
      vi.advanceTimersByTime(200);
    });
    expect(apiMock.clipboardWriteText).not.toHaveBeenCalled();
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalCopyOnSelect: true } }),
    );
    act(() => {
      selections[0]!();
      selections[0]!();
      vi.advanceTimersByTime(150);
    });
    expect(apiMock.clipboardWriteText).toHaveBeenCalledOnce();
    expect(apiMock.clipboardWriteText).toHaveBeenCalledWith("selected text");
    expect(terminal.focus).not.toHaveBeenCalled();
    act(() => {
      selections[0]!();
      vi.advanceTimersByTime(150);
    });
    expect(apiMock.clipboardWriteText).toHaveBeenCalledOnce();
    terminal.getSelection.mockReturnValue("new selection");
    act(() => {
      selections[0]!();
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalCopyOnSelect: false } });
      vi.advanceTimersByTime(150);
    });
    expect(apiMock.clipboardWriteText).toHaveBeenCalledOnce();
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalCopyOnSelect: true } }),
    );
    act(() => selections[0]!());
    view.unmount();
    act(() => vi.advanceTimersByTime(200));
    expect(apiMock.clipboardWriteText).toHaveBeenCalledOnce();
  });

  it("uses copy/paste right-click mode live, clears the copied selection, and always permits Shift+right-click", async () => {
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(instances).toHaveLength(1));
    const host = view.container.querySelector(".terminal-host")!;
    const terminal = instances[0]!;
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalRightClick: "copyPaste" } }),
    );
    terminal.hasSelection.mockReturnValue(true);
    fireEvent.contextMenu(host);
    expect(copyMock).toHaveBeenCalledWith("selected text");
    expect(terminal.clearSelection).toHaveBeenCalledOnce();
    expect(useContextMenu.getState().menu).toBeNull();
    fireEvent.contextMenu(host);
    await waitFor(() => expect(terminal.paste).toHaveBeenCalledWith("pasted\ntext"));
    fireEvent.contextMenu(host, { shiftKey: true });
    expect(useContextMenu.getState().menu?.items).toHaveLength(3);
    expect(copyMock).toHaveBeenCalledOnce();
    expect(apiMock.clipboardReadText).toHaveBeenCalledOnce();
  });

  it("uses paste-only right-click mode even with a selection, with Shift opening the menu", async () => {
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(instances).toHaveLength(1));
    const host = view.container.querySelector(".terminal-host")!;
    act(() =>
      useSettings.setState({ settings: { ...DEFAULT_SETTINGS, terminalRightClick: "paste" } }),
    );
    instances[0]!.hasSelection.mockReturnValue(true);
    fireEvent.contextMenu(host);
    await waitFor(() => expect(instances[0]!.paste).toHaveBeenCalled());
    expect(copyMock).not.toHaveBeenCalled();
    fireEvent.contextMenu(host, { shiftKey: true });
    expect(useContextMenu.getState().menu?.items).toHaveLength(3);
  });

  it("uses the native clipboard bridge and xterm paste for Shift+Insert", async () => {
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(keyboard).toHaveLength(1));
    const event = new KeyboardEvent("keydown", {
      key: "Insert",
      shiftKey: true,
      cancelable: true,
    });
    expect(keyboard[0]!(event)).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(apiMock.clipboardReadText).toHaveBeenCalledOnce();
    await waitFor(() => expect(instances[0]!.paste).toHaveBeenCalledWith("pasted\ntext"));
    expect(apiMock.sshWrite).not.toHaveBeenCalled();
  });

  it("copies the selection for Ctrl+Insert and consumes the browser shortcut", async () => {
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(keyboard).toHaveLength(1));
    instances[0]!.hasSelection.mockReturnValue(true);
    const event = new KeyboardEvent("keydown", {
      key: "Insert",
      ctrlKey: true,
      cancelable: true,
    });
    expect(keyboard[0]!(event)).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(copyMock).toHaveBeenCalledWith("selected text");
    expect(apiMock.clipboardReadText).not.toHaveBeenCalled();
    expect(apiMock.sshWrite).not.toHaveBeenCalled();
  });

  it("pastes through xterm for Ctrl+V and Ctrl+Shift+V without emitting control bytes", async () => {
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(keyboard).toHaveLength(1));
    for (const shiftKey of [false, true]) {
      const event = new KeyboardEvent("keydown", {
        key: "v",
        ctrlKey: true,
        shiftKey,
        cancelable: true,
      });
      expect(keyboard[0]!(event)).toBe(false);
      expect(event.defaultPrevented).toBe(true);
    }
    await waitFor(() => expect(instances[0]!.paste).toHaveBeenCalledTimes(2));
    expect(instances[0]!.paste).toHaveBeenCalledWith("pasted\ntext");
    expect(apiMock.sshWrite).not.toHaveBeenCalled();
  });

  it("keeps Ctrl+C as SIGINT without a selection, copies selected text, and ignores IME", async () => {
    render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(keyboard).toHaveLength(1));
    expect(keyboard[0]!(new KeyboardEvent("keydown", { key: "c", ctrlKey: true }))).toBe(true);
    instances[0]!.hasSelection.mockReturnValue(true);
    expect(keyboard[0]!(new KeyboardEvent("keydown", { key: "c", ctrlKey: true }))).toBe(false);
    expect(copyMock).toHaveBeenCalledWith("selected text");
    expect(
      keyboard[0]!(new KeyboardEvent("keydown", { key: "v", ctrlKey: true, isComposing: true })),
    ).toBe(true);
    expect(apiMock.clipboardReadText).not.toHaveBeenCalled();
  });

  it.each(["Enter", "NumpadEnter"])(
    "keeps the IME %s keydown in xterm but suppresses its terminal release",
    async (code) => {
      render(<TerminalPage sessionId="s1" active />);
      await waitFor(() => expect(keyboard).toHaveLength(1));
      const press = new KeyboardEvent("keydown", {
        key: "Enter",
        code,
        keyCode: 229,
        cancelable: true,
      });
      expect(keyboard[0]!(press)).toBe(true);
      expect(press.defaultPrevented).toBe(false);
      for (const event of [
        new KeyboardEvent("keydown", {
          key: "Enter",
          code,
          keyCode: 13,
          repeat: true,
          cancelable: true,
        }),
        new KeyboardEvent("keypress", { key: "Enter", code, keyCode: 13, cancelable: true }),
        new KeyboardEvent("keyup", { key: "Enter", code, keyCode: 13, cancelable: true }),
      ]) {
        expect(keyboard[0]!(event)).toBe(false);
        expect(event.defaultPrevented).toBe(false);
      }
      expect(keyboard[0]!(new KeyboardEvent("keydown", { key: "Enter", code, keyCode: 13 }))).toBe(
        true,
      );
      expect(keyboard[0]!(new KeyboardEvent("keyup", { key: "Enter", code, keyCode: 13 }))).toBe(
        true,
      );
      // Fresh nonrepeat presses recover if the preceding keyup was lost.
      expect(keyboard[0]!(press)).toBe(true);
      expect(keyboard[0]!(new KeyboardEvent("keydown", { key: "Enter", code, keyCode: 13 }))).toBe(
        true,
      );
      expect(keyboard[0]!(new KeyboardEvent("keyup", { key: "Enter", code, keyCode: 13 }))).toBe(
        true,
      );
      expect(keyboard[0]!(new KeyboardEvent("keydown", { key: "Process", keyCode: 229 }))).toBe(
        true,
      );
      expect(
        keyboard[0]!(
          new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, isComposing: true }),
        ),
      ).toBe(true);
      expect(apiMock.sshWrite).not.toHaveBeenCalled();
    },
  );

  it("tracks Process Enter by physical code while leaving unrelated 229 keys alone", async () => {
    render(<TerminalPage sessionId="s1" active />);
    await waitFor(() => expect(keyboard).toHaveLength(1));
    expect(
      keyboard[0]!(new KeyboardEvent("keydown", { key: "Process", code: "Enter", keyCode: 229 })),
    ).toBe(true);
    expect(
      keyboard[0]!(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13 })),
    ).toBe(false);
    expect(
      keyboard[0]!(new KeyboardEvent("keydown", { key: "Process", code: "KeyA", keyCode: 229 })),
    ).toBe(true);
    expect(
      keyboard[0]!(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13 })),
    ).toBe(true);
    expect(apiMock.sshWrite).not.toHaveBeenCalled();
  });

  it("supports macOS Command shortcuts", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "platform");
    Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
    try {
      render(<TerminalPage sessionId="s1" active={false} />);
      await waitFor(() => expect(keyboard).toHaveLength(1));
      instances[0]!.hasSelection.mockReturnValue(true);
      expect(keyboard[0]!(new KeyboardEvent("keydown", { key: "c", metaKey: true }))).toBe(false);
      expect(copyMock).toHaveBeenCalledWith("selected text");
      expect(keyboard[0]!(new KeyboardEvent("keydown", { key: "a", metaKey: true }))).toBe(false);
      expect(instances[0]!.selectAll).toHaveBeenCalledOnce();
      expect(
        keyboard[0]!(new KeyboardEvent("keydown", { key: "v", metaKey: true, shiftKey: true })),
      ).toBe(false);
      await waitFor(() => expect(instances[0]!.paste).toHaveBeenCalled());
    } finally {
      if (original) {
        Object.defineProperty(navigator, "platform", original);
      } else {
        Reflect.deleteProperty(navigator, "platform");
      }
    }
  });

  it("sends macOS editing commands as input through the real SSH callback, never paste", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "platform");
    Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
    try {
      render(<TerminalPage sessionId="s1" active />);
      await waitFor(() => expect(keyboard).toHaveLength(1));
      for (const [key, expected, modifier] of [
        ["ArrowLeft", "\x01", "metaKey"],
        ["ArrowRight", "\x05", "metaKey"],
        ["ArrowLeft", "\x1bb", "altKey"],
        ["ArrowRight", "\x1bf", "altKey"],
        ["Backspace", "\x15", "metaKey"],
        ["Delete", "\x0b", "metaKey"],
      ] as const) {
        const event = new KeyboardEvent("keydown", { key, [modifier]: true, cancelable: true });
        expect(keyboard[0]!(event)).toBe(false);
        expect(event.defaultPrevented).toBe(true);
        await waitFor(() =>
          expect(apiMock.sshWrite).toHaveBeenLastCalledWith("s1", encodeBase64(expected)),
        );
      }
      expect(instances[0]!.paste).not.toHaveBeenCalled();
      const composing = new KeyboardEvent("keydown", {
        key: "ArrowLeft",
        metaKey: true,
        isComposing: true,
      });
      const before = apiMock.sshWrite.mock.calls.length;
      expect(keyboard[0]!(composing)).toBe(true);
      expect(apiMock.sshWrite).toHaveBeenCalledTimes(before);
    } finally {
      if (original) Object.defineProperty(navigator, "platform", original);
      else Reflect.deleteProperty(navigator, "platform");
    }
  });

  it("lets negotiated keyboard encoding own editing defaults unless the user customizes them", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "platform");
    Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
    try {
      render(<TerminalPage sessionId="s1" active />);
      await waitFor(() => expect(keyboard).toHaveLength(1));
      const instance = instances[0]!;
      Object.assign(instance, { _core: { coreService: { kittyKeyboard: { flags: 7 } } } });
      const press = () =>
        new KeyboardEvent("keydown", {
          key: "ArrowLeft",
          metaKey: true,
          cancelable: true,
        });
      expect(keyboard[0]!(press())).toBe(true);
      expect(apiMock.sshWrite).not.toHaveBeenCalled();
      act(() =>
        useSettings.setState({
          settings: {
            ...useSettings.getState().settings,
            keyboardShortcuts: { "terminal.lineStart": ["Meta+ArrowLeft"] },
          },
        }),
      );
      expect(keyboard[0]!(press())).toBe(false);
      expect(apiMock.sshWrite).toHaveBeenLastCalledWith("s1", encodeBase64("\x01"));
      act(() =>
        useSettings.setState({
          settings: {
            ...useSettings.getState().settings,
            keyboardShortcuts: {},
            shortcutRules: {
              "terminal.lineStart": {
                "Meta+ArrowLeft": { priority: 100, propagation: "continue" },
              },
            },
          },
        }),
      );
      expect(keyboard[0]!(press())).toBe(true);
      await waitFor(() => expect(apiMock.sshWrite).toHaveBeenCalledTimes(2));
    } finally {
      if (original) Object.defineProperty(navigator, "platform", original);
      else Reflect.deleteProperty(navigator, "platform");
    }
  });

  it("opens copy, paste and select-all actions in the terminal context menu", async () => {
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(instances).toHaveLength(1));
    fireEvent.contextMenu(view.container.querySelector(".terminal-host")!, {
      clientX: 20,
      clientY: 30,
    });
    const menu = useContextMenu.getState().menu!;
    expect([menu.x, menu.y]).toEqual([20, 30]);
    expect(menu.items).toHaveLength(3);
    expect(menu.items[0]!.disabled).toBe(true);
    menu.items[1]!.onSelect();
    await waitFor(() => expect(instances[0]!.paste).toHaveBeenCalledWith("pasted\ntext"));
    menu.items[2]!.onSelect();
    expect(instances[0]!.selectAll).toHaveBeenCalledOnce();
  });

  it("does not paste after unmount or after the remote session closes", async () => {
    let read!: (text: string) => void;
    apiMock.clipboardReadText.mockImplementation(
      () =>
        new Promise((resolve) => {
          read = resolve;
        }),
    );
    const view = render(<TerminalPage sessionId="s1" active={false} />);
    await waitFor(() => expect(keyboard).toHaveLength(1));
    keyboard[0]!(new KeyboardEvent("keydown", { key: "v", ctrlKey: true }));
    await act(async () => {
      eventMock.onSshClosed.mock.calls[0]![0]({ sessionId: "s1" });
    });
    await act(async () => read("late text"));
    expect(instances[0]!.paste).not.toHaveBeenCalled();
    view.unmount();
    keyboard[0]!(new KeyboardEvent("keydown", { key: "v", ctrlKey: true }));
    expect(apiMock.clipboardReadText).toHaveBeenCalledTimes(1);
  });
});
