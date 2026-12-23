import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RdpSurface } from "@/features/rdp/RdpSurface";
import { rdpApi } from "@/lib/api/rdp";
import "@/i18n/i18n";

vi.mock("@/lib/api/rdp", () => ({ rdpApi: { frame: vi.fn(), input: vi.fn() } }));

beforeEach(() => {
  vi.mocked(rdpApi.frame).mockResolvedValue(new Uint8Array());
  vi.mocked(rdpApi.input).mockResolvedValue(undefined);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("PointerEvent", MouseEvent);
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 300, 150),
  );
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn();
  HTMLCanvasElement.prototype.releasePointerCapture = vi.fn();
  HTMLCanvasElement.prototype.hasPointerCapture = vi.fn(() => true);
});
const open = () =>
  render(<RdpSurface sessionId="desktop" generation={2} inputEpoch={0} active visible />);

describe("RDP keyboard and mouse", () => {
  it("returns to local controls even when application key combinations are disabled", () => {
    const onFocusToolbar = vi.fn();
    render(
      <RdpSurface
        sessionId="desktop"
        generation={2}
        inputEpoch={0}
        active
        visible
        applicationShortcuts={false}
        onFocusToolbar={onFocusToolbar}
      />,
    );
    const keyboard = screen.getByLabelText("Remote desktop keyboard input");
    expect(
      fireEvent.keyDown(keyboard, { key: "Home", code: "Home", ctrlKey: true, altKey: true }),
    ).toBe(false);
    expect(onFocusToolbar).toHaveBeenCalledOnce();
    expect(rdpApi.input).not.toHaveBeenCalled();
  });
  it.each([
    ["remote", true],
    ["local", false],
    ["both", true],
  ] as const)("renders the %s cursor mode", async (mode, remoteVisible) => {
    render(
      <RdpSurface
        sessionId="desktop"
        generation={2}
        inputEpoch={0}
        active
        visible
        cursorMode={mode}
      />,
    );
    const canvas = screen.getByLabelText("Remote desktop");
    expect(canvas.parentElement?.getAttribute("data-cursor-mode")).toBe(mode);
    fireEvent.pointerMove(canvas, { clientX: 150, clientY: 75 });
    await waitFor(() =>
      expect(document.querySelector(".rdp-remote-cursor") !== null).toBe(remoteVisible),
    );
  });
  it.each([
    [1000, 700],
    [1280, 800],
  ])("switches from fixed dimensions to a %i × %i window", async (width, height) => {
    let resize!: ResizeObserverCallback;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const view = render(
      <RdpSurface
        sessionId="desktop"
        generation={2}
        inputEpoch={0}
        active
        visible
        display="1920x1080"
      />,
    );
    await waitFor(() =>
      expect(rdpApi.input).toHaveBeenCalledWith(
        "desktop",
        2,
        {
          kind: "resize",
          width: 1920,
          height: 1080,
        },
        0,
      ),
    );
    expect(observe).not.toHaveBeenCalled();
    view.rerender(
      <RdpSurface
        sessionId="desktop"
        generation={2}
        inputEpoch={0}
        active
        visible
        display="window"
      />,
    );
    expect(observe).toHaveBeenCalledOnce();
    act(() =>
      resize([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver),
    );
    await waitFor(() =>
      expect(rdpApi.input).toHaveBeenLastCalledWith(
        "desktop",
        2,
        {
          kind: "resize",
          width,
          height,
        },
        0,
      ),
    );
    view.rerender(
      <RdpSurface
        sessionId="desktop"
        generation={2}
        inputEpoch={0}
        active
        visible
        display="1280x800"
      />,
    );
    expect(disconnect).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(rdpApi.input).toHaveBeenLastCalledWith(
        "desktop",
        2,
        {
          kind: "resize",
          width: 1280,
          height: 800,
        },
        0,
      ),
    );
  });

  it("uses the stored custom dimensions when custom resolution is selected", async () => {
    render(
      <RdpSurface
        sessionId="desktop"
        generation={2}
        inputEpoch={0}
        active
        visible
        display="custom"
        customWidth={1728}
        customHeight={1117}
      />,
    );
    await waitFor(() =>
      expect(rdpApi.input).toHaveBeenCalledWith(
        "desktop",
        2,
        {
          kind: "resize",
          width: 1728,
          height: 1117,
        },
        0,
      ),
    );
  });
  it("sends text and IME once, preserves shortcut key releases and releases on focus loss", async () => {
    open();
    const keyboard = screen.getByLabelText("Remote desktop keyboard input");
    fireEvent.input(keyboard, { target: { value: "hello" } });
    fireEvent.compositionStart(keyboard);
    fireEvent.input(keyboard, { target: { value: "中" }, isComposing: true });
    fireEvent.compositionEnd(keyboard, { data: "中文" });
    fireEvent.input(keyboard, { target: { value: "中文" } });
    fireEvent.keyDown(keyboard, { key: "Control", code: "ControlLeft", ctrlKey: true });
    fireEvent.keyDown(keyboard, { key: "a", code: "KeyA", ctrlKey: true });
    fireEvent.keyUp(keyboard, { key: "Control", code: "ControlLeft" });
    fireEvent.keyUp(keyboard, { key: "a", code: "KeyA" });
    fireEvent.keyDown(keyboard, { key: "Shift", code: "ShiftLeft", shiftKey: true });
    fireEvent.blur(keyboard);
    await waitFor(() => expect(rdpApi.input).toHaveBeenCalledTimes(8));
    const events = vi.mocked(rdpApi.input).mock.calls.map((call) => call[2]);
    expect(events.filter((event) => event.kind === "text")).toEqual([
      { kind: "text", text: "hello" },
      { kind: "text", text: "中文" },
    ]);
    expect(events.at(-1)).toMatchObject({
      kind: "key",
      code: "ShiftLeft",
      pressed: false,
      shift: true,
    });
    expect(
      events.find((event) => event.kind === "key" && event.code === "KeyA" && !event.pressed),
    ).toBeTruthy();
  });

  it("sends drag release outside the surface and mouse wheel with protocol direction", async () => {
    open();
    const canvas = screen.getByLabelText("Remote desktop");
    fireEvent.pointerDown(canvas, { button: 0, clientX: 150, clientY: 75 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 900, clientY: -20 });
    fireEvent.wheel(canvas, { clientX: 150, clientY: 75, deltaY: 100 });
    await waitFor(() => expect(rdpApi.input).toHaveBeenCalledTimes(3));
    expect(rdpApi.input).toHaveBeenNthCalledWith(
      1,
      "desktop",
      2,
      {
        kind: "pointerButton",
        button: 0,
        pressed: true,
        x: 150,
        y: 75,
      },
      0,
    );
    expect(rdpApi.input).toHaveBeenNthCalledWith(
      2,
      "desktop",
      2,
      {
        kind: "pointerButton",
        button: 0,
        pressed: false,
        x: 299,
        y: 0,
      },
      0,
    );
    expect(rdpApi.input).toHaveBeenNthCalledWith(
      3,
      "desktop",
      2,
      {
        kind: "wheel",
        delta: -120,
        x: 150,
        y: 75,
      },
      0,
    );
  });

  it("preserves text after an IME commit without a trailing input event", async () => {
    open();
    const keyboard = screen.getByLabelText("Remote desktop keyboard input");
    fireEvent.compositionStart(keyboard);
    fireEvent.compositionEnd(keyboard, { data: "a" });
    fireEvent.keyDown(keyboard, { key: "a", code: "KeyA" });
    fireEvent.input(keyboard, { target: { value: "a" } });
    fireEvent.compositionStart(keyboard);
    fireEvent.compositionEnd(keyboard, { data: "中" });
    fireEvent.paste(keyboard, { clipboardData: { getData: () => "中" } });
    await waitFor(() => expect(rdpApi.input).toHaveBeenCalledTimes(4));
    expect(vi.mocked(rdpApi.input).mock.calls.map((call) => call[2])).toEqual([
      { kind: "text", text: "a" },
      { kind: "text", text: "a" },
      { kind: "text", text: "中" },
      { kind: "text", text: "中" },
    ]);
  });

  it("allows the native paste shortcut and injects text with modifiers released", async () => {
    open();
    const keyboard = screen.getByLabelText("Remote desktop keyboard input");
    fireEvent.keyDown(keyboard, { key: "Control", code: "ControlLeft", ctrlKey: true });
    expect(fireEvent.keyDown(keyboard, { key: "v", code: "KeyV", ctrlKey: true })).toBe(true);
    fireEvent.paste(keyboard, { clipboardData: { getData: () => "local\r\nclipboard" } });
    fireEvent.keyUp(keyboard, { key: "Control", code: "ControlLeft" });
    await waitFor(() => expect(rdpApi.input).toHaveBeenCalledTimes(5));
    const events = vi.mocked(rdpApi.input).mock.calls.map((call) => call[2]);
    expect(events).toMatchObject([
      { kind: "key", code: "ControlLeft", pressed: true },
      { kind: "key", code: "ControlLeft", pressed: false },
      { kind: "text", text: "local\nclipboard" },
      { kind: "key", code: "ControlLeft", pressed: true },
      { kind: "key", code: "ControlLeft", pressed: false },
    ]);
  });

  it("releases held input when deactivated and suspends reads while hidden", async () => {
    const view = open();
    fireEvent.keyDown(screen.getByLabelText("Remote desktop keyboard input"), {
      key: "Alt",
      code: "AltLeft",
      altKey: true,
    });
    await waitFor(() => expect(rdpApi.frame).toHaveBeenCalledOnce());
    view.rerender(
      <RdpSurface
        sessionId="desktop"
        generation={2}
        inputEpoch={0}
        active={false}
        visible={false}
      />,
    );
    await waitFor(() => expect(rdpApi.input).toHaveBeenCalledTimes(2));
    expect(rdpApi.input).toHaveBeenLastCalledWith(
      "desktop",
      2,
      expect.objectContaining({ code: "AltLeft", pressed: false }),
      0,
    );
    const reads = vi.mocked(rdpApi.frame).mock.calls.length;
    await act(async () => {
      await new Promise((done) => window.setTimeout(done, 70));
    });
    expect(rdpApi.frame).toHaveBeenCalledTimes(reads);
  });
  it("releases held keys and buttons on ordinary unmount with the live input epoch", async () => {
    const view = open();
    fireEvent.keyDown(screen.getByLabelText("Remote desktop keyboard input"), {
      key: "Control",
      code: "ControlLeft",
      ctrlKey: true,
    });
    fireEvent.pointerDown(screen.getByLabelText("Remote desktop"), {
      button: 0,
      clientX: 150,
      clientY: 75,
    });
    await waitFor(() => expect(rdpApi.input).toHaveBeenCalledTimes(2));
    view.unmount();
    await waitFor(() => expect(rdpApi.input).toHaveBeenCalledTimes(4));
    expect(vi.mocked(rdpApi.input).mock.calls.slice(2)).toEqual([
      ["desktop", 2, expect.objectContaining({ code: "ControlLeft", pressed: false }), 0],
      [
        "desktop",
        2,
        expect.objectContaining({ kind: "pointerButton", button: 0, pressed: false }),
        0,
      ],
    ]);
  });
});
