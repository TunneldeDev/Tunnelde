import i18n from "@/i18n/i18n";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SatelliteApp } from "@/app/windows/SatelliteApp";
import type { RdpWindowModel } from "@/features/rdp/NativeRdpPage";
import { useNativeRdpTitles } from "@/features/rdp/nativeTitles";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import { useWindowViews, type WindowViewRecord } from "@/lib/panels/native/windowViews";
import { createPanelViewState } from "@/lib/panels/state/viewState";
import { remoteDesktopTab } from "@/store/workspace/remoteDesktop";
import { createDefaultSettings } from "@/lib/prefs/defaults";

const mock = vi.hoisted(() => ({ initialize: vi.fn(), move: vi.fn() }));
vi.mock("@/lib/panels/native/windowClient", () => ({ initializePanelWindow: mock.initialize }));
vi.mock("@/lib/panels/native/windowSatellite", () => ({
  startSatelliteViews: () => ({ ready: Promise.resolve(), dispose() {}, close() {} }),
}));
vi.mock("@/lib/panels/native/windowMoves", async (original) => ({
  ...(await original<object>()),
  movePanelToWindow: mock.move,
}));
// Keep the real read-model hook, satellite mapping and detached tab chrome.
// Rendering/input and native readiness are separate from this title boundary.
vi.mock("@/features/rdp/RdpDesktopPage", () => ({ RdpDesktopPage: () => null }));
vi.mock("@/components/layout/panels/NativePanelView", () => ({
  NativePanelView: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/lib/prefs/appearance", () => ({
  applyAppearance: vi.fn(),
  observeSystemAppearance: () => () => {},
}));

const panelId = "rdp:5bb69a17-4ad1-4ddb-a6fa-3cbf15102899";
function record(key = "offer-one", generation = 1): WindowViewRecord {
  return {
    panelId,
    key,
    staged: false,
    controller: createPanelViewState(),
    lease: { panelId, windowId: "satellite", generation },
  };
}
function model(host = "desktop.example", port = 3389): RdpWindowModel {
  return {
    appearance: createDefaultSettings(),
    language: "en-US",
    platform: "windows",
    fromHost: true,
    target: { host, port, username: "private-login", hostId: "saved-host" },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
function fixture() {
  const listeners = new Set<() => void>();
  const control = vi.fn().mockResolvedValue(null);
  const client = {
    windowId: "satellite",
    control,
    show: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn(),
    subscribe: vi.fn(async (changed: () => void) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    }),
    onPanelFocus: vi.fn().mockResolvedValue(() => {}),
    claimPresentations: vi.fn().mockResolvedValue([]),
    claimPanelMoves: vi.fn().mockResolvedValue([]),
    listPluginUi: vi.fn().mockResolvedValue([]),
  };
  mock.initialize.mockResolvedValue(client as unknown as PanelWindowClient);
  return {
    ...client,
    refresh: () => act(() => listeners.forEach((changed) => changed())),
    put: (entry?: WindowViewRecord) =>
      act(() => useWindowViews.setState({ entries: new Map(entry ? [[panelId, entry]] : []) })),
  };
}
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mock.move.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  useWindowViews.setState({ entries: new Map() });
  expect(useNativeRdpTitles.getState().titles).toEqual({});
});

it("labels an RDP tab in the current locale with a monitor before metadata arrives", async () => {
  await i18n.changeLanguage("zh-CN");
  const f = fixture();
  const pending = deferred<RdpWindowModel>();
  f.control.mockReturnValue(pending.promise);
  render(<SatelliteApp />);
  await waitFor(() => expect(mock.initialize).toHaveBeenCalledOnce());
  f.put(record());
  const tab = await screen.findByRole("tab");
  expect(tab.querySelector(".td-tab__label")?.textContent).toBe(i18n.t("rdp.title"));
  expect(tab.querySelector("svg.lucide-monitor")).not.toBeNull();
  expect(within(tab).getByRole("button", { name: i18n.t("common.close") })).toBeDefined();
  expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(tab.id);
  await act(async () => {
    await i18n.changeLanguage("en-US");
  });
  expect(tab.querySelector(".td-tab__label")?.textContent).toBe("RDP desktop");
});

it.each([
  ["desktop.example", 3389, "desktop.example:3389"],
  ["192.0.2.24", 3390, "192.0.2.24:3390"],
  ["2001:db8::24", 3391, "[2001:db8::24]:3391"],
])("uses the main RDP endpoint title for accepted %s metadata", async (host, port, expected) => {
  const f = fixture();
  const data = model(host, port);
  f.control.mockResolvedValue(data);
  const view = render(<SatelliteApp />);
  await waitFor(() => expect(mock.initialize).toHaveBeenCalledOnce());
  const entry = record();
  f.put(entry);
  expect(remoteDesktopTab(data.target).title).toBe(expected);
  await waitFor(() =>
    expect(screen.getByRole("tab").querySelector(".td-tab__label")?.textContent).toBe(expected),
  );
  expect(f.control).toHaveBeenCalledWith({ action: "readModel", lease: entry.lease });
  expect(screen.getByRole("tab").textContent).not.toContain("private-login");
  expect(useNativeRdpTitles.getState().titles).toEqual({
    [panelId]: { key: entry.key, title: expected },
  });
  expect(screen.getByRole("region", { name: expected })).toBeDefined();
  const close = within(screen.getByRole("tab")).getByRole("button", { name: "Close" });
  fireEvent.click(close);
  expect(mock.move).toHaveBeenCalledWith(panelId, "main");
  view.unmount();
});

it("refreshes accepted endpoint metadata and ignores a read from a replaced view", async () => {
  const f = fixture();
  f.control.mockResolvedValue(model());
  render(<SatelliteApp />);
  await waitFor(() => expect(mock.initialize).toHaveBeenCalledOnce());
  f.put(record());
  await screen.findByText("desktop.example:3389", { selector: ".td-tab__label" });
  const oldRead = deferred<RdpWindowModel>();
  f.control.mockReturnValue(oldRead.promise);
  f.refresh();
  const newRead = deferred<RdpWindowModel>();
  f.control.mockReturnValue(newRead.promise);
  f.put(record("offer-two", 2));
  await waitFor(() =>
    expect(screen.getByRole("tab").querySelector(".td-tab__label")?.textContent).toBe(
      i18n.t("rdp.title"),
    ),
  );
  await act(async () => oldRead.resolve(model("retired.example")));
  expect(screen.getByRole("tab").textContent).not.toContain("retired.example");
  await act(async () => newRead.resolve(model("replacement.example", 3392)));
  await screen.findByText("replacement.example:3392", { selector: ".td-tab__label" });
  f.control.mockResolvedValue(model("updated.example", 3393));
  f.refresh();
  await screen.findByText("updated.example:3393", { selector: ".td-tab__label" });
  f.put();
  expect(screen.queryByRole("tab")).toBeNull();
  expect(useNativeRdpTitles.getState().titles).toEqual({});
  const returning = deferred<RdpWindowModel>();
  f.control.mockReturnValue(returning.promise);
  f.put(record("offer-three", 3));
  await waitFor(() =>
    expect(screen.getByRole("tab").querySelector(".td-tab__label")?.textContent).toBe(
      i18n.t("rdp.title"),
    ),
  );
});

it("retains the accepted staged title through promotion without changing tab accessibility", async () => {
  const f = fixture();
  f.control.mockResolvedValue(model("staged.example", 3394));
  render(<SatelliteApp />);
  await waitFor(() => expect(mock.initialize).toHaveBeenCalledOnce());
  const staged = { ...record(), staged: true, lease: undefined };
  f.put(staged);
  const label = "staged.example:3394";
  await screen.findByText(label, { selector: ".td-tab__label" });
  expect(f.control).toHaveBeenCalledWith({ action: "stagedModel", id: staged.key });
  const tab = screen.getByRole("tab");
  const pending = deferred<RdpWindowModel>();
  f.control.mockReturnValue(pending.promise);
  const lease = { panelId, windowId: "satellite", generation: 2 };
  f.put({ ...staged, staged: false, lease });
  await waitFor(() => expect(f.control).toHaveBeenCalledWith({ action: "readModel", lease }));
  expect(screen.getByRole("tab")).toBe(tab);
  expect(tab.querySelector(".td-tab__label")?.textContent).toBe(label);
  expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(tab.id);
  expect(within(tab).getByRole("button", { name: "Close" })).toBeDefined();
  await act(async () => pending.resolve(model("promoted.example", 3395)));
  await screen.findByText("promoted.example:3395", { selector: ".td-tab__label" });
});

it("does not restore cached metadata when a pending read finishes after close", async () => {
  const f = fixture();
  const pending = deferred<RdpWindowModel>();
  f.control.mockReturnValue(pending.promise);
  const view = render(<SatelliteApp />);
  await waitFor(() => expect(mock.initialize).toHaveBeenCalledOnce());
  const entry = record();
  f.put(entry);
  await waitFor(() =>
    expect(f.control).toHaveBeenCalledWith({ action: "readModel", lease: entry.lease }),
  );
  f.put();
  await act(async () => pending.resolve(model("closed.example")));
  expect(useNativeRdpTitles.getState().titles).toEqual({});
  expect(screen.queryByRole("tab")).toBeNull();
  view.unmount();
});
