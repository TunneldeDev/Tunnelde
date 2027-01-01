import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { useWorkspace } from "@/store/workspace";
import { useNavigation } from "@/store/workspace/navigation";
import { useSsh } from "@/store/session/ssh";
import { useMonitor } from "@/store/monitor/monitor";
import { useSettings } from "@/store/preferences/settings";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import type { MonitorClient, MonitorFrame } from "@/lib/api/monitor";
import type { RemoteStats } from "@/lib/api/types";
import { nativeEvents } from "@/lib/events/native";
import { MonitorPage } from "@/features/monitor/MonitorPage";
import { nativeMonitor, startNativeMonitoring } from "@/features/monitor/runtime/native";

const session = {
  id: "m1",
  hostId: "h1",
  address: "qa@example:22",
  title: "Example",
  cols: 80,
  rows: 24,
  connectedAt: 20,
};
const stats = {
  cpuPercent: 30,
  cpuCount: 4,
  memoryTotal: 100,
  memoryUsed: 42,
  sampledAt: 61000,
  processes: [],
} as unknown as RemoteStats;
const point = {
  at: 61000,
  cpu: 30,
  memory: 42,
  disk: null,
  rx: null,
  tx: null,
  diskRead: null,
  diskWrite: null,
};
const missing = { count: 0, max: 0, average: 0 };
const frame: MonitorFrame = {
  stats,
  paused: false,
  loading: false,
  error: null,
  followDefault: true,
  minutes: 15,
  window: {
    samples: [point],
    count: 9532,
    summaries: {
      cpu: { count: 9532, max: 99, average: 14 },
      memory: { count: 9532, max: 66, average: 44 },
      network: missing,
      disk: missing,
    },
  },
};
const client = {
  control: vi.fn<MonitorClient["control"]>(),
  frame: vi.fn<MonitorClient["frame"]>(),
};
const initial = useWorkspace.getState();
let changed: (id: string) => void;
let stop: () => void;
const view = (open: boolean, visible: boolean, overview = false) => ({
  action: "view",
  view: { open, visible, overview },
});
function visibility(value: string) {
  Object.defineProperty(document, "visibilityState", { configurable: true, value });
  document.dispatchEvent(new Event("visibilitychange"));
}
beforeEach(() => {
  visibility("visible");
  useWorkspace.setState(initial, true);
  useWorkspace.getState().ensureWelcome();
  useSsh.setState({ sessions: [session] });
  useMonitor.setState({ entries: {} });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, disconnectOnPanelClose: false } });
  client.control.mockReset().mockResolvedValue();
  client.frame.mockReset().mockResolvedValue(frame);
  vi.spyOn(nativeEvents, "on").mockImplementation(async (_name, handler) => {
    changed = handler as (id: string) => void;
    return () => {};
  });
  stop = startNativeMonitoring(client);
});
afterEach(() => {
  cleanup();
  stop();
  vi.restoreAllMocks();
  visibility("visible");
  useWorkspace.setState(initial, true);
});

describe("native monitor presentation", () => {
  it("retains hidden tabs including an unmounted tray restore, and stops on explicit close", async () => {
    const ws = useWorkspace.getState();
    ws.openMonitor(session);
    await waitFor(() => expect(client.control).toHaveBeenLastCalledWith("m1", view(true, true)));
    ws.openPage("settings");
    await waitFor(() => expect(client.control).toHaveBeenLastCalledWith("m1", view(true, false)));
    stop();
    client.control.mockClear();
    client.frame.mockClear();
    stop = startNativeMonitoring(client);
    await waitFor(() =>
      expect(client.control).toHaveBeenCalledExactlyOnceWith("m1", view(true, false)),
    );
    changed("m1");
    expect(client.frame).not.toHaveBeenCalled();
    ws.openMonitor(session);
    await waitFor(() => expect(client.frame).toHaveBeenCalledWith("m1"));
    ws.close("monitor:m1");
    await waitFor(() => expect(client.control).toHaveBeenLastCalledWith("m1", view(false, false)));
    expect(useSsh.getState().sessions).toEqual([session]);
  });

  it("coalesces page and overview, suppresses hidden reads and ignores stale replies after disconnect", async () => {
    let release!: (data: MonitorFrame) => void;
    client.frame.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    useWorkspace.getState().openMonitor(session);
    const stopOverview = nativeMonitor()!.register({ id: "m1", source: "overview", visible: true });
    await waitFor(() =>
      expect(client.control).toHaveBeenLastCalledWith("m1", view(true, true, true)),
    );
    await waitFor(() => expect(client.frame).toHaveBeenCalledOnce());
    changed("m1");
    changed("m1");
    expect(client.frame).toHaveBeenCalledOnce();
    visibility("hidden");
    await waitFor(() => expect(client.control).toHaveBeenLastCalledWith("m1", view(true, false)));
    release(frame);
    await Promise.resolve();
    expect(useMonitor.getState().entries.m1).toBeUndefined();
    expect(() => nativeMonitor()!.control("m1", { action: "refresh" })).toThrow("inactive");
    stopOverview();
    visibility("visible");
    await waitFor(() => expect(client.frame).toHaveBeenCalledTimes(2));
    useSsh.getState().forget("m1");
    release(frame);
    await Promise.resolve();
    expect(useMonitor.getState().entries.m1).toBeUndefined();
  });

  it("serializes close before immediate reopen and ignores invalidations for unrelated sessions", async () => {
    const ws = useWorkspace.getState();
    ws.openMonitor(session);
    await waitFor(() => expect(client.frame).toHaveBeenCalled());
    let done!: () => void;
    client.control.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          done = resolve;
        }),
    );
    ws.close("monitor:m1");
    await waitFor(() => expect(client.control).toHaveBeenLastCalledWith("m1", view(false, false)));
    ws.openMonitor(session);
    await Promise.resolve();
    expect(client.control).toHaveBeenCalledTimes(2);
    done();
    await waitFor(() => expect(client.control).toHaveBeenLastCalledWith("m1", view(true, true)));
    const reads = client.frame.mock.calls.length;
    changed("another");
    expect(client.frame).toHaveBeenCalledTimes(reads);
  });

  it("does not render an obsolete range when a sample completes during a range change", async () => {
    useWorkspace.getState().openMonitor(session);
    await waitFor(() => expect(useMonitor.getState().entries.m1?.recording?.minutes).toBe(15));
    let done!: () => void;
    client.control.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          done = resolve;
        }),
    );
    client.frame.mockClear();
    nativeMonitor()!.control("m1", { action: "range", minutes: 60 });
    await waitFor(() => expect(done).toBeDefined());
    changed("m1");
    expect(client.frame).not.toHaveBeenCalled();
    client.frame.mockResolvedValue({ ...frame, minutes: 60, followDefault: false });
    done();
    await waitFor(() => expect(useMonitor.getState().entries.m1?.recording?.minutes).toBe(60));
    expect(client.frame).toHaveBeenCalledOnce();
  });

  it("does not redraw an inactive monitor for overview-only notifications", async () => {
    useWorkspace.getState().openMonitor(session);
    const page = render(<MonitorPage sessionId="m1" />);
    await screen.findByText("avg 14% · peak 99%");
    page.rerender(<MonitorPage sessionId="m1" active={false} />);
    act(() => useMonitor.getState().publish("m1", { ...frame, window: null }));
    expect(screen.getByText("avg 14% · peak 99%")).toBeTruthy();
    act(() =>
      useMonitor.getState().publish("m1", { ...frame, window: { ...frame.window!, count: 9600 } }),
    );
    page.rerender(<MonitorPage sessionId="m1" />);
    expect(page.container.querySelector(".monitor-controls__status")?.textContent).toContain(
      "9600",
    );
  });

  it("updates a paused chart when its selected range expires without requesting a sample", async () => {
    const paused = { ...frame, paused: true, followDefault: false, minutes: 1 };
    client.frame.mockResolvedValue(paused);
    useWorkspace.getState().openMonitor(session);
    render(<MonitorPage sessionId="m1" />);
    await screen.findByText("avg 14% · peak 99%");
    expect(screen.getByRole("button", { name: "Resume sampling" })).toBeTruthy();
    client.control.mockClear();
    client.frame.mockResolvedValue({
      ...paused,
      window: {
        count: 0,
        samples: [],
        summaries: { cpu: missing, memory: missing, network: missing, disk: missing },
      },
    });

    changed("m1");

    await waitFor(() => expect(screen.queryByText("avg 14% · peak 99%")).toBeNull());
    expect(screen.getByRole("button", { name: "Resume sampling" })).toBeTruthy();
    expect(client.control).not.toHaveBeenCalled();
    visibility("hidden");
    const reads = client.frame.mock.calls.length;
    changed("m1");
    expect(client.frame).toHaveBeenCalledTimes(reads);
  });

  it("uses full-window statistics, selects a bounded time range, pauses sampling and opens monitoring settings", async () => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, monitorHistoryMinutes: 60 } });
    useWorkspace.getState().openMonitor(session);
    const page = render(<MonitorPage sessionId="m1" />);
    await waitFor(() =>
      expect(page.container.querySelector(".monitor-controls__status")?.textContent).toContain(
        "9532",
      ),
    );
    expect(screen.getByText("avg 14% · peak 99%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Time range" }));
    expect(screen.queryByRole("option", { name: "24 hours" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "1 hour" }));
    await waitFor(() =>
      expect(client.control).toHaveBeenLastCalledWith("m1", { action: "range", minutes: 60 }),
    );
    client.frame.mockResolvedValue({ ...frame, minutes: 60, followDefault: false, paused: true });
    fireEvent.click(screen.getByRole("button", { name: "Pause sampling" }));
    await screen.findByRole("button", { name: "Resume sampling" });
    expect(client.control).toHaveBeenLastCalledWith("m1", { action: "pause", paused: true });
    expect(screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled")).toBe(true);
    client.frame.mockResolvedValue(frame);
    fireEvent.click(screen.getByRole("button", { name: "Resume sampling" }));
    await screen.findByRole("button", { name: "Pause sampling" });
    act(() => fireEvent.click(screen.getByRole("button", { name: "Monitoring settings" })));
    expect(useWorkspace.getState().activeId).toBe("page:settings");
    expect(useNavigation.getState().settingsSection).toBe("monitor");
  });
});
