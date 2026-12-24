import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RdpSurface } from "@/features/rdp/RdpSurface";
import { ToastHost } from "@/components/ui/overlay/Toast";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { useToasts } from "@/store/ui/toasts";
import "@/i18n/i18n";

const native = vi.hoisted(() => ({
  isTauri: vi.fn(() => false),
  isMinimized: vi.fn(async () => false),
  onResized: vi.fn(),
}));
vi.mock("@/lib/api/ipc", () => ({ isTauri: native.isTauri }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => native }));

vi.mock("@/lib/api/rdp", () => ({
  rdpApi: { frame: vi.fn(), input: vi.fn(), session: vi.fn() },
}));
vi.mock("@/features/rdp/frame", () => ({
  paintFrame: vi.fn((_element, packet: Uint8Array) => packet[0]),
}));
const onSnapshot = vi.fn();
const desktop = () =>
  render(
    <RdpSurface
      sessionId="desktop"
      generation={2}
      inputEpoch={0}
      active
      visible
      onSnapshot={onSnapshot}
    />,
  );
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
let hidden = false;
function minimize(value: boolean) {
  hidden = value;
  fireEvent(document, new Event("visibilitychange"));
}
let resized: ResizeObserverCallback;
beforeEach(() => {
  hidden = false;
  native.isTauri.mockReturnValue(false);
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: ResizeObserverCallback) {
        resized = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.mocked(rdpApi.frame).mockResolvedValue(Uint8Array.of(5));
  vi.mocked(rdpApi.input).mockResolvedValue(undefined);
  useToasts.setState({ items: [] });
});
it("tracks native minimization in WebView2 even when document.hidden stays false", async () => {
  native.isTauri.mockReturnValue(true);
  const stop = vi.fn();
  native.onResized.mockResolvedValue(stop);
  const view = desktop();
  await advance(40);
  const resize = native.onResized.mock.calls[0]![0] as () => void;
  let release!: (value: boolean) => void;
  native.isMinimized.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  act(resize);
  native.isMinimized.mockResolvedValueOnce(true);
  await act(async () => resize());
  const count = vi.mocked(rdpApi.frame).mock.calls.length;
  await act(async () => release(false));
  await advance(1500);
  expect(document.hidden).toBe(false);
  expect(rdpApi.frame).toHaveBeenCalledTimes(count);
  await act(async () => resize());
  expect(rdpApi.frame).toHaveBeenLastCalledWith("desktop", 2, 0);
  view.unmount();
  await advance(1);
  expect(stop).toHaveBeenCalledOnce();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useToasts.setState({ items: [] });
});
function stalled(id?: number, active = true) {
  return (
    <>
      <ToastHost />
      <RdpSurface
        sessionId="desktop"
        generation={2}
        inputEpoch={3}
        stalledResize={id ? { id, width: 1920, height: 1080 } : undefined}
        active={active}
        visible
      />
    </>
  );
}

it("offers one reconnect for an outstanding resolution, never for an idle desktop", async () => {
  vi.mocked(rdpApi.frame).mockResolvedValue(new Uint8Array());
  const view = render(stalled());
  await advance(15_000);
  expect(useToasts.getState().items).toHaveLength(0);
  view.rerender(stalled(7));
  view.rerender(stalled(7));
  await advance(6000);
  expect(screen.getByText(/1920 × 1080/)).toBeTruthy();
  const button = screen.getByRole("button", { name: "Reconnect" });
  expect(rdpApi.input).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(button));
  expect(rdpApi.input).toHaveBeenCalledExactlyOnceWith(
    "desktop",
    2,
    { kind: "retryResize", id: 7 },
    3,
  );
  expect(useToasts.getState().items).toHaveLength(0);
});

it("retires stale resize prompts on recovery, replacement, deactivation, minimize and close", async () => {
  const view = render(stalled(1));
  const old = useToasts.getState().items[0]!.action!;
  view.rerender(stalled(2));
  expect(useToasts.getState().items).toHaveLength(1);
  await old.onClick();
  view.rerender(stalled());
  expect(useToasts.getState().items).toHaveLength(0);
  view.rerender(stalled(3, false));
  expect(useToasts.getState().items).toHaveLength(0);
  view.rerender(stalled(3));
  minimize(true);
  expect(useToasts.getState().items).toHaveLength(0);
  minimize(false);
  const latest = useToasts.getState().items[0]!.action!;
  view.unmount();
  await latest.onClick();
  expect(useToasts.getState().items).toHaveLength(0);
  expect(rdpApi.input).not.toHaveBeenCalled();
});
it("pauses a still-active tab on minimize, releases input and requests all pixels on restore", async () => {
  desktop();
  await advance(34);
  expect(rdpApi.frame).toHaveBeenLastCalledWith("desktop", 2, 5);
  fireEvent.keyDown(screen.getByLabelText("Remote desktop keyboard input"), {
    code: "AltLeft",
    key: "Alt",
    altKey: true,
  });
  act(() =>
    resized(
      [{ contentRect: { width: 1000, height: 700 } } as ResizeObserverEntry],
      {} as ResizeObserver,
    ),
  );
  minimize(true);
  const count = vi.mocked(rdpApi.frame).mock.calls.length;
  await advance(2000);
  expect(rdpApi.frame).toHaveBeenCalledTimes(count);
  expect(rdpApi.input).toHaveBeenCalledTimes(2);
  expect(rdpApi.input).toHaveBeenLastCalledWith(
    "desktop",
    2,
    expect.objectContaining({ pressed: false }),
    0,
  );
  minimize(false);
  await advance(1);
  expect(rdpApi.frame).toHaveBeenLastCalledWith("desktop", 2, 0);
  await advance(34);
  expect(rdpApi.frame).toHaveBeenLastCalledWith("desktop", 2, 5);
  fireEvent(screen.getByLabelText("Remote desktop"), new Event("contextrestored"));
  expect(rdpApi.frame).toHaveBeenLastCalledWith("desktop", 2, 0);
});

it("ignores late input and frame errors from a previous visible interval", async () => {
  let fail!: (error: Error) => void;
  const request = new Promise<never>((_, reject) => {
    fail = reject;
  });
  vi.mocked(rdpApi.frame).mockReturnValueOnce(request);
  vi.mocked(rdpApi.input).mockReturnValueOnce(request);
  desktop();
  fireEvent.keyDown(screen.getByLabelText("Remote desktop keyboard input"), {
    code: "AltLeft",
    key: "Alt",
    altKey: true,
  });
  await advance(1);
  minimize(true);
  minimize(false);
  fail(new Error("rdp.frameUnavailable"));
  await advance(40);
  expect(useToasts.getState().items).toHaveLength(0);
  expect(rdpApi.frame).toHaveBeenLastCalledWith("desktop", 2, 5);
});
it("rechecks native recovery before notifying about a retired frame", async () => {
  const recovery: RdpSessionSnapshot = {
    sessionId: "desktop",
    generation: 2,
    inputEpoch: 1,
    status: "reconnecting",
    revision: 8,
    error: null,
    certificate: null,
  };
  vi.mocked(rdpApi.session).mockResolvedValue(recovery);
  vi.mocked(rdpApi.frame).mockRejectedValueOnce({
    code: "notFound",
    message: "rdp.frameUnavailable",
  });
  desktop();
  await advance(1);
  expect(onSnapshot).toHaveBeenCalledWith(recovery);
  expect(useToasts.getState().items).toHaveLength(0);
});
it("notifies once per ongoing failure and reports a later outage after recovery", async () => {
  const error = { code: "io", message: "rdp.frameUnavailable" };
  vi.mocked(rdpApi.frame).mockRejectedValue(error);
  desktop();
  await advance(1000);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(useToasts.getState().items).toMatchObject([
    { variant: "error", details: { domain: "rdp", operation: "frame" } },
  ]);
  vi.mocked(rdpApi.frame).mockResolvedValueOnce(Uint8Array.of(7));
  await advance(1000);
  expect(useToasts.getState().items).toHaveLength(2);
});
