import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RdpDesktopPage } from "@/features/rdp/RdpDesktopPage";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { nativeEvents } from "@/lib/events/native";
import "@/i18n/i18n";

vi.mock("@/lib/api/rdp", () => ({
  rdpApi: { session: vi.fn(), frame: vi.fn(), input: vi.fn() },
}));
vi.mock("@/lib/events/native", () => ({
  nativeEvents: { on: vi.fn().mockResolvedValue(() => undefined) },
}));

const target = { host: "desktop.example.invalid", port: 3389, username: "alex" };
const connected: RdpSessionSnapshot = {
  sessionId: "desktop",
  generation: 2,
  inputEpoch: 0,
  revision: 1,
  status: "connected",
  error: null,
  certificate: null,
};
const home = { key: "Home", code: "Home", ctrlKey: true, altKey: true };
const input = () => vi.mocked(rdpApi.input).mock.calls.map((call) => call[2]);
const flush = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });

beforeEach(() => {
  vi.mocked(nativeEvents.on).mockResolvedValue(() => undefined);
  vi.mocked(rdpApi.session).mockResolvedValue(connected);
  vi.mocked(rdpApi.frame).mockResolvedValue(new Uint8Array());
  vi.mocked(rdpApi.input).mockResolvedValue(undefined);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

async function open() {
  const view = render(<RdpDesktopPage sessionId="desktop" target={target} active visible />);
  const keyboard = await screen.findByRole("textbox", { name: "Remote desktop keyboard input" });
  keyboard.focus();
  return { ...view, keyboard };
}

describe("RDP keyboard return to local controls", () => {
  it.each([false, true])(
    "returns focus and releases held keys with fullscreen=%s",
    async (fullscreen) => {
      const { container, keyboard } = await open();
      const page = container.querySelector(".rdp-page")!;
      const exit = vi.fn();
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: fullscreen ? page : null,
      });
      Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
      try {
        fireEvent.keyDown(keyboard, { key: "Control", code: "ControlLeft", ctrlKey: true });
        fireEvent.keyDown(keyboard, { key: "Alt", code: "AltLeft", ctrlKey: true, altKey: true });
        expect(fireEvent.keyDown(keyboard, home)).toBe(false);
        const toolbar = screen.getByRole("group", { name: "Remote desktop toolbar" });
        expect(document.activeElement).toBe(toolbar);
        expect(toolbar.tabIndex).toBe(-1);
        fireEvent.keyUp(document.activeElement!, home);
        fireEvent.keyUp(document.activeElement!, { key: "Alt", code: "AltLeft" });
        fireEvent.keyUp(document.activeElement!, { key: "Control", code: "ControlLeft" });
        await flush();
        expect(input()).toMatchObject([
          { kind: "key", code: "ControlLeft", pressed: true },
          { kind: "key", code: "AltLeft", pressed: true },
          { kind: "key", code: "ControlLeft", pressed: false },
          { kind: "key", code: "AltLeft", pressed: false },
        ]);
        expect(document.fullscreenElement).toBe(fullscreen ? page : null);
        expect(exit).not.toHaveBeenCalled();
      } finally {
        Reflect.deleteProperty(document, "fullscreenElement");
        Reflect.deleteProperty(document, "exitFullscreen");
      }
    },
  );

  it("associates the visible shortcut cue with remote keyboard input", async () => {
    const { keyboard } = await open();
    const hint = document.getElementById(keyboard.getAttribute("aria-describedby")!)!;
    expect(hint.textContent).toBe("Ctrl+Alt+Home to return to toolbar");
    expect(hint.closest(".rdp-toolbar")).toBeTruthy();
    expect(keyboard.getAttribute("aria-keyshortcuts")).toBe("Control+Alt+Home");
  });

  it.each([
    { key: "Tab", code: "Tab" },
    { key: "Tab", code: "Tab", shiftKey: true },
    { key: "Escape", code: "Escape" },
  ])("continues forwarding $key with shift=$shiftKey", async (key) => {
    const { keyboard } = await open();
    expect(fireEvent.keyDown(keyboard, key)).toBe(false);
    expect(fireEvent.keyUp(keyboard, key)).toBe(false);
    expect(document.activeElement).toBe(keyboard);
    await flush();
    expect(input()).toMatchObject([
      { kind: "key", code: key.code, pressed: true, shift: !!key.shiftKey },
      { kind: "key", code: key.code, pressed: false, shift: !!key.shiftKey },
    ]);
  });

  it.each(["composition", "native", "legacy", "AltGraph", "shift", "meta", "plain"])(
    "preserves %s input without returning focus",
    async (kind) => {
      const { keyboard } = await open();
      if (kind === "composition") fireEvent.compositionStart(keyboard);
      const event = new KeyboardEvent("keydown", {
        ...home,
        bubbles: true,
        cancelable: true,
        isComposing: kind === "native",
        keyCode: kind === "legacy" ? 229 : 0,
        shiftKey: kind === "shift",
        metaKey: kind === "meta",
        ctrlKey: kind !== "plain",
        altKey: kind !== "plain",
      });
      if (kind === "AltGraph")
        Object.defineProperty(event, "getModifierState", {
          value: (key: string) => key === "AltGraph",
        });
      fireEvent(keyboard, event);
      fireEvent.keyUp(keyboard, home);
      await flush();
      expect(document.activeElement).toBe(keyboard);
      if (["composition", "native", "legacy"].includes(kind)) {
        expect(event.defaultPrevented).toBe(false);
        expect(input()).toEqual([]);
      } else {
        expect(input()).toMatchObject([
          { kind: "key", code: "Home", pressed: true },
          { kind: "key", code: "Home", pressed: false },
        ]);
      }
    },
  );

  it("leaves toolbar controls, login fields and other panels alone", async () => {
    const { keyboard, unmount } = await open();
    const resolution = screen.getByRole("button", { name: "Resolution" });
    resolution.focus();
    expect(fireEvent.keyDown(resolution, home)).toBe(true);
    expect(document.activeElement).toBe(resolution);
    unmount();
    vi.mocked(rdpApi.session).mockResolvedValue({ ...connected, status: "disconnected" });
    render(<RdpDesktopPage sessionId="desktop" target={target} active visible />);
    const login = await screen.findByRole("textbox", { name: "User" });
    login.focus();
    expect(fireEvent.keyDown(login, home)).toBe(true);
    expect(document.activeElement).toBe(login);
    const other = document.createElement("textarea");
    document.body.append(other);
    other.focus();
    expect(fireEvent.keyDown(other, home)).toBe(true);
    expect(document.activeElement).toBe(other);
    other.remove();
    await flush();
    expect(input()).toEqual([]);
    expect(keyboard.isConnected).toBe(false);
  });
});
