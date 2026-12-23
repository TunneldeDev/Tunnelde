import { useToasts } from "@/store/ui/toasts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RdpDesktopPage } from "@/features/rdp/RdpDesktopPage";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { nativeEvents } from "@/lib/events/native";
import "@/i18n/i18n";

vi.mock("@/lib/api/rdp", () => ({
  rdpApi: {
    disconnect: vi.fn(),
    session: vi.fn(),
    frame: vi.fn(),
    input: vi.fn(),
  },
}));
vi.mock("@/lib/events/native", () => ({ nativeEvents: { on: vi.fn() } }));

const sessionId = "416573a0-0137-4c66-b569-11bb829b91c3";
const target = { host: "desktop.example.invalid", port: 3389, username: "alex" };
const snapshot = (status: RdpSessionSnapshot["status"]): RdpSessionSnapshot => ({
  sessionId,
  generation: 1,
  inputEpoch: 0,
  revision: status === "connected" ? 1 : 2,
  status,
  error: status === "error" ? "rdp.connectionFailed" : null,
  certificate: null,
});
let receive: (next: RdpSessionSnapshot) => void;
let fullscreenElement: Element | null;
let request: ReturnType<typeof vi.fn<HTMLElement["requestFullscreen"]>>;
let exit: ReturnType<typeof vi.fn<Document["exitFullscreen"]>>;
const combo = { code: "Enter", key: "Enter", ctrlKey: true, altKey: true };
const keyCalls = () =>
  vi
    .mocked(rdpApi.input)
    .mock.calls.flatMap(([, , input]) =>
      input.kind === "key" ? [{ code: input.code, pressed: input.pressed }] : [],
    );
const changed = (element: Element | null) => {
  fullscreenElement = element;
  fireEvent(document, new Event("fullscreenchange"));
};
const flushInput = async () => {
  await act(async () => {
    // The production surface serializes input through a promise queue.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

beforeEach(() => {
  fullscreenElement = null;
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => fullscreenElement,
  });
  request = vi.fn<HTMLElement["requestFullscreen"]>().mockImplementation(async function (
    this: HTMLElement,
  ) {
    await Promise.resolve();
    changed(this);
  });
  exit = vi.fn<Document["exitFullscreen"]>().mockImplementation(async () => {
    await Promise.resolve();
    changed(null);
  });
  Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
    configurable: true,
    value: request,
  });
  Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
  vi.mocked(nativeEvents.on).mockImplementation((_name, callback) => {
    receive = callback as typeof receive;
    return Promise.resolve(() => undefined);
  });
  vi.mocked(rdpApi.session).mockResolvedValue(snapshot("connected"));
  vi.mocked(rdpApi.frame).mockResolvedValue(new Uint8Array());
  vi.mocked(rdpApi.input).mockResolvedValue(undefined);
  vi.mocked(rdpApi.disconnect).mockResolvedValue(snapshot("disconnected"));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(async () => {
  cleanup();
  await flushInput();
  Reflect.deleteProperty(document, "fullscreenElement");
  Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
  Reflect.deleteProperty(document, "exitFullscreen");
});

async function open() {
  const contents = (active = true, visible = true) => (
    <RdpDesktopPage sessionId={sessionId} target={target} active={active} visible={visible} />
  );
  const view = render(contents());
  await screen.findByLabelText("Remote desktop");
  return {
    ...view,
    page: view.container.querySelector<HTMLElement>(".rdp-page")!,
    keyboard: screen.getByLabelText("Remote desktop keyboard input"),
    contents,
  };
}

describe("RDP fullscreen ownership and input", () => {
  it.each(["Enter", "NumpadEnter"])(
    "consumes shortcut %s down, repeats and up while releasing remote modifiers",
    async (code) => {
      const { keyboard } = await open();
      const shortcut = { ...combo, code };
      fireEvent.keyDown(keyboard, { code: "ControlLeft", key: "Control", ctrlKey: true });
      fireEvent.keyDown(keyboard, { code: "AltLeft", key: "Alt", ctrlKey: true, altKey: true });
      expect(fireEvent.keyDown(keyboard, shortcut)).toBe(false);
      fireEvent.keyDown(keyboard, { ...shortcut, repeat: true });
      fireEvent.keyDown(keyboard, shortcut);
      fireEvent.keyUp(keyboard, { code: "ControlLeft", key: "Control" });
      fireEvent.keyUp(keyboard, { code: "AltLeft", key: "Alt" });
      expect(fireEvent.keyUp(keyboard, { code, key: "Enter" })).toBe(false);
      await flushInput();
      expect(request).toHaveBeenCalledOnce();
      expect(exit).not.toHaveBeenCalled();
      expect(keyCalls()).toEqual([
        { code: "ControlLeft", pressed: true },
        { code: "AltLeft", pressed: true },
        { code: "ControlLeft", pressed: false },
        { code: "AltLeft", pressed: false },
      ]);
    },
  );

  it("preserves ordinary Enter, remote shortcuts and keys outside the page", async () => {
    const { keyboard } = await open();
    fireEvent.keyDown(keyboard, { code: "Enter", key: "Enter" });
    fireEvent.keyDown(keyboard, { ...combo, repeat: true });
    fireEvent.keyUp(keyboard, combo);
    fireEvent.keyDown(keyboard, { code: "KeyA", key: "a", ctrlKey: true });
    fireEvent.keyUp(keyboard, { code: "KeyA", key: "a" });
    fireEvent.keyDown(document.body, combo);
    fireEvent.keyUp(document.body, combo);
    await flushInput();
    expect(request).not.toHaveBeenCalled();
    expect(keyCalls()).toEqual([
      { code: "Enter", pressed: true },
      { code: "Enter", pressed: true },
      { code: "Enter", pressed: false },
      { code: "KeyA", pressed: true },
      { code: "KeyA", pressed: false },
    ]);
  });

  it("ignores IME confirmation, legacy IME events and initial key repeats", async () => {
    const { keyboard } = await open();
    fireEvent.keyDown(keyboard, { ...combo, isComposing: true });
    fireEvent.keyUp(keyboard, combo);
    fireEvent.keyDown(keyboard, { ...combo, keyCode: 229 });
    fireEvent.keyUp(keyboard, combo);
    fireEvent.compositionStart(keyboard);
    fireEvent.keyDown(keyboard, combo);
    fireEvent.keyUp(keyboard, combo);
    fireEvent.compositionEnd(keyboard, { data: "" });
    fireEvent.keyDown(keyboard, { ...combo, repeat: true });
    fireEvent.keyUp(keyboard, combo);
    expect(request).not.toHaveBeenCalled();
    fireEvent.keyDown(keyboard, combo);
    fireEvent.keyUp(keyboard, combo);
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
  });

  it("preserves shortcuts with extra modifiers and AltGraph", async () => {
    const { keyboard } = await open();
    for (const extra of [{ shiftKey: true }, { metaKey: true }]) {
      fireEvent.keyDown(keyboard, { ...combo, ...extra });
      fireEvent.keyUp(keyboard, { ...combo, ...extra });
    }
    const altGraph = new KeyboardEvent("keydown", { ...combo, bubbles: true, cancelable: true });
    Object.defineProperty(altGraph, "getModifierState", {
      value: (key: string) => key === "AltGraph",
    });
    fireEvent(keyboard, altGraph);
    fireEvent.keyUp(keyboard, combo);
    await flushInput();
    expect(request).not.toHaveBeenCalled();
    expect(keyCalls().filter((input) => input.code === "Enter")).toHaveLength(6);
  });

  it.each(["disconnected", "error"] as const)("exits owned fullscreen on %s", async (status) => {
    const { page } = await open();
    act(() => changed(page));
    await screen.findByRole("button", { name: "Exit full screen" });
    act(() => receive(snapshot(status)));
    await screen.findByRole("button", { name: "Connect" });
    await waitFor(() => expect(exit).toHaveBeenCalledOnce());
    expect(fullscreenElement).toBeNull();
  });

  it("exits fullscreen after the disconnect action", async () => {
    const { page } = await open();
    act(() => changed(page));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(exit).toHaveBeenCalledOnce());
    expect(rdpApi.disconnect).toHaveBeenCalledWith(sessionId);
  });

  it.each(["inactive", "hidden", "unmounted"])(
    "releases owned fullscreen when %s",
    async (state) => {
      const view = await open();
      act(() => changed(view.page));
      if (state === "unmounted") view.unmount();
      else view.rerender(view.contents(state !== "inactive", state !== "hidden"));
      await waitFor(() => expect(exit).toHaveBeenCalledOnce());
      expect(fullscreenElement).toBeNull();
      expect(rdpApi.disconnect).not.toHaveBeenCalled();
    },
  );

  it("leaves another page's fullscreen and key handling alone", async () => {
    const view = await open();
    const other = document.createElement("section");
    act(() => changed(other));
    fireEvent.keyDown(view.keyboard, combo);
    fireEvent.keyUp(view.keyboard, combo);
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    act(() => receive(snapshot("disconnected")));
    view.unmount();
    await flushInput();
    expect(request).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    expect(fullscreenElement).toBe(other);
    expect(keyCalls()).toContainEqual({ code: "Enter", pressed: true });
    expect(keyCalls()).toContainEqual({ code: "Enter", pressed: false });
  });

  it.each(["disconnected", "unmounted"])("retires an entry completing after %s", async (state) => {
    let finish!: () => void;
    request.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const view = await open();
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    expect(request).toHaveBeenCalledOnce();
    if (state === "unmounted") view.unmount();
    else act(() => receive(snapshot("disconnected")));
    await act(async () => {
      // The entry promise can settle before its fullscreenchange is delivered.
      fullscreenElement = view.page;
      finish();
    });
    await waitFor(() => expect(exit).toHaveBeenCalledOnce());
    act(() => changed(null));
    expect(fullscreenElement).toBeNull();
  });

  it("retires a late fullscreenchange while an entry request is still pending", async () => {
    let finish!: () => void;
    request.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const view = await open();
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    act(() => receive(snapshot("error")));
    act(() => changed(view.page));
    await waitFor(() => expect(exit).toHaveBeenCalledOnce());
    await act(async () => finish());
    expect(exit).toHaveBeenCalledOnce();
  });

  it("does not revive a cancelled entry after the page becomes active again", async () => {
    let finish!: () => void;
    request.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const view = await open();
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    view.rerender(view.contents(false));
    view.rerender(view.contents());
    await act(async () => {
      fullscreenElement = view.page;
      finish();
    });
    await waitFor(() => expect(exit).toHaveBeenCalledOnce());
    expect(fullscreenElement).toBeNull();
  });

  it("does not exit another owner's fullscreen when an old entry settles", async () => {
    let finish!: () => void;
    request.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const view = await open();
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    view.unmount();
    const other = document.createElement("section");
    await act(async () => {
      changed(other);
      finish();
    });
    expect(exit).not.toHaveBeenCalled();
    expect(fullscreenElement).toBe(other);
  });

  it("reports rejected entry, allows retry and synchronizes without waiting for the event", async () => {
    request.mockRejectedValueOnce(new Error("Fullscreen denied"));
    const { page } = await open();
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    await waitFor(() =>
      expect(useToasts.getState().items.some((item) => item.message === "Fullscreen denied")).toBe(
        true,
      ),
    );
    request.mockImplementation(async () => {
      fullscreenElement = page;
    });
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    await screen.findByRole("button", { name: "Exit full screen" });
    act(() => changed(page));
    act(() => changed(null));
    await screen.findByRole("button", { name: "Full screen" });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("keeps an explicit exit and shortcut available if automatic exit is rejected", async () => {
    exit.mockRejectedValueOnce(new Error("Exit denied"));
    const { page } = await open();
    act(() => changed(page));
    act(() => receive(snapshot("error")));
    await waitFor(() => expect(exit).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(useToasts.getState().items.some((item) => item.message === "Exit denied")).toBe(true),
    );
    await screen.findByRole("button", { name: "Exit full screen" });
    expect(fireEvent.keyDown(page, combo)).toBe(false);
    expect(fireEvent.keyUp(page, combo)).toBe(false);
    await waitFor(() => expect(exit).toHaveBeenCalledTimes(2));
    expect(fullscreenElement).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it("forgets an exit rejection after Esc and automatically exits the next fullscreen entry", async () => {
    exit.mockRejectedValueOnce(new Error("Exit denied"));
    const { page } = await open();
    act(() => changed(page));
    act(() => receive(snapshot("disconnected")));
    await screen.findByRole("button", { name: "Exit full screen" });
    await waitFor(() => expect(useToasts.getState().items.length).toBeGreaterThan(0));
    expect(exit).toHaveBeenCalledOnce();
    act(() => changed(null));
    act(() => receive({ ...snapshot("connected"), revision: 3 }));
    fireEvent.click(await screen.findByRole("button", { name: "Full screen" }));
    await screen.findByRole("button", { name: "Exit full screen" });
    act(() => receive({ ...snapshot("disconnected"), revision: 4 }));
    await waitFor(() => expect(exit).toHaveBeenCalledTimes(2));
    expect(fullscreenElement).toBeNull();
  });
  it.each(["cancel", "exit", "success"])(
    "preserves fullscreen during recovery with reachable %s",
    async (action) => {
      const { page } = await open();
      act(() => changed(page));
      act(() => receive({ ...snapshot("reconnecting"), inputEpoch: 1, reconnectAttempt: 2 }));
      expect(fullscreenElement).toBe(page);
      expect(exit).not.toHaveBeenCalled();
      expect(screen.queryByLabelText("Remote desktop")).toBeNull();
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", false);
      expect(screen.getByRole("button", { name: "Exit full screen" })).toHaveProperty(
        "disabled",
        false,
      );
      if (action === "cancel") {
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        await waitFor(() => expect(rdpApi.disconnect).toHaveBeenCalledWith(sessionId));
        await waitFor(() => expect(exit).toHaveBeenCalledOnce());
      } else if (action === "exit") {
        fireEvent.click(screen.getByRole("button", { name: "Exit full screen" }));
        await waitFor(() => expect(exit).toHaveBeenCalledOnce());
        expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", false);
        expect(rdpApi.disconnect).not.toHaveBeenCalled();
      } else {
        act(() => receive({ ...snapshot("connected"), revision: 3, inputEpoch: 1 }));
        await screen.findByLabelText("Remote desktop");
        expect(fullscreenElement).toBe(page);
        expect(exit).not.toHaveBeenCalled();
      }
    },
  );
});
