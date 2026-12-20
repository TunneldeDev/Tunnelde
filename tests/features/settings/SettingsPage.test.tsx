import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n/i18n";

import { SettingsPage } from "@/features/settings/SettingsPage";
import { api } from "@/lib/api/ipc";
import { installGeometry, positions } from "./runtime/navigationGeometry";

import { createDefaultSettings } from "@/lib/prefs/defaults";

import type { AppInfo, SettingsPatch } from "@/lib/api/types";

import { useSettings } from "@/store/preferences/settings";

import { useNavigation } from "@/store/workspace/navigation";

import { useDialogs } from "@/store/ui/dialogs";

import { useWorkspace } from "@/store/workspace";

import { ToastHost } from "@/components/ui/overlay/Toast";

import { useToasts } from "@/store/ui/toasts";

vi.mock("@/features/terminal/components/TerminalPreview", () => ({ TerminalPreview: () => null }));

const defaults = createDefaultSettings("windows");

const update = vi.fn(async (patch: SettingsPatch) => {
  useSettings.setState((state) => ({ settings: { ...state.settings, ...patch } }));
  return true;
});

const reset = vi.fn(async () => {
  useSettings.setState({ settings: defaults });
});

const row = (key: string) => {
  const element = document.querySelector<HTMLElement>(`[data-setting="${key}"]`);
  if (!element) throw new Error(`Missing setting ${key}`);
  return within(element);
};

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("en-US");
  useSettings.setState({
    settings: { ...defaults },
    info: { os: "windows", defaultSettings: defaults } as AppInfo,
    ready: true,
    saving: false,
    error: null,
    update,
    reset,
  });
  useNavigation.setState({ settingsSection: "general" });
  useToasts.setState({ items: [] });
  useDialogs.setState({ dialog: { kind: "none" } });
});
describe("settings discovery and scoped resets", () => {
  it("navigates network subgroups and reveals the collapsed trust table from Security", async () => {
    const load = vi.spyOn(api, "knownHostsList").mockResolvedValue([]);
    useSettings.setState({ settings: { ...defaults, settingsNavigationDepth: "full" } });
    useNavigation.setState({ settingsSection: "network" });
    render(<SettingsPage />);
    const nav = within(screen.getByRole("navigation", { name: "Settings" }));
    for (const key of ["network.default", "network.profiles", "network.features", "network.plugins", "network.test"] as const) {
      expect(nav.getByRole("button", { name: i18n.t(key) })).toBeTruthy();
    }
    fireEvent.click(nav.getByRole("button", { name: i18n.t("network.profiles") }));
    expect(document.getElementById("settings-network-profiles")).toBeTruthy();
    fireEvent.click(nav.getByRole("button", { name: "Security" }));
    expect(document.querySelector<HTMLDetailsElement>('[data-settings-group="known-hosts"]')!.open).toBe(false);
    installGeometry(document);
    fireEvent.click(nav.getByRole("button", { name: "Trusted hosts" }));
    await waitFor(() => expect(document.querySelector<HTMLDetailsElement>('[data-settings-group="known-hosts"]')!.open).toBe(true));
    expect(await screen.findByRole("table", { name: "Trusted hosts" })).toBeTruthy();
    await waitFor(() => expect(load).toHaveBeenCalled());
    vi.restoreAllMocks();
  });
  it("offers default-on draft recovery with storage disclosure, opt-out and reset", async () => {
    useNavigation.setState({ settingsSection: "editor" });
    render(<SettingsPage />);
    const control = row("editorDraftRecovery");
    expect(control.getByRole("switch").getAttribute("aria-checked")).toBe("true");
    expect(control.getByText(/Enabled by default/)).toBeTruthy();
    expect(control.getByText(/without encryption/)).toBeTruthy();
    await act(async () => fireEvent.click(control.getByRole("switch")));
    expect(update).toHaveBeenLastCalledWith({ editorDraftRecovery: false });
    await act(async () => fireEvent.click(control.getByRole("button", { name: /^Reset / })));
    expect(update).toHaveBeenLastCalledWith({ editorDraftRecovery: true });
    expect(control.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  });
  it("collapses storage locations without unmounting its contents and expands matching search results", () => {
    useNavigation.setState({ settingsSection: "advanced" });
    render(<SettingsPage />);
    const disclosure = document.querySelector<HTMLDetailsElement>(
      '[data-settings-group="storage"]',
    )!;
    const contents = disclosure.querySelector(".settings-preference-group__body");
    expect(disclosure.open).toBe(false);
    fireEvent.click(disclosure.querySelector("summary")!);
    expect(disclosure.open).toBe(true);
    fireEvent.click(disclosure.querySelector("summary")!);
    expect(disclosure.open).toBe(false);
    expect(disclosure.querySelector(".settings-preference-group__body")).toBe(contents);
    fireEvent.change(screen.getByRole("textbox", { name: "Search settings" }), {
      target: { value: "@id:storage" },
    });
    expect(disclosure.open).toBe(true);
  });

  it("retains filters when activating the settings tab without an explicit category request", () => {
    render(<SettingsPage />);
    const search = screen.getByRole("textbox", { name: "Search settings" }) as HTMLInputElement;
    fireEvent.change(search, { target: { value: "@section:terminal" } });
    act(() => useWorkspace.getState().openPage("settings"));
    expect(search.value).toBe("@section:terminal");
  });
  it("returns to the top when explicitly opening the already-selected category", () => {
    useNavigation.setState({ settingsSection: "updates" });
    render(<SettingsPage />);
    const body = document.querySelector<HTMLElement>(".settings__body")!;
    expect(body).toBeTruthy();
    body.scrollTop = 400;
    act(() => useWorkspace.getState().openPage("updates"));
    expect(body.scrollTop).toBe(0);
  });
  it("opens update details from a notification even with a retained settings filter", async () => {
    useNavigation.setState({ settingsSection: "updates" });
    render(
      <>
        <SettingsPage />
        <ToastHost />
      </>,
    );
    const search = screen.getByRole("textbox", { name: "Search settings" }) as HTMLInputElement;
    fireEvent.change(search, { target: { value: "@section:terminal" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /modified/i }));
    expect(screen.queryByLabelText("Updates")).toBeNull();
    act(() =>
      useToasts.getState().push("Update sources could not be reached", "error", {
        label: "View update details",
        onClick: () => useWorkspace.getState().openPage("updates"),
      }),
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "View update details" })),
    );
    expect(search.value).toBe("");
    expect((screen.getByRole("checkbox", { name: /modified/i }) as HTMLInputElement).checked).toBe(
      false,
    );
    expect(screen.getByRole("button", { name: "Check for updates" })).toBeTruthy();
    expect(screen.queryByText("Update sources could not be reached")).toBeNull();
  });
  it("shows one host-owned shortcut editor when several advanced fields match", () => {
    render(<SettingsPage />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search settings" }), {
      target: { value: "@id:shortcutRules,showShortcutDetails" },
    });
    expect(screen.getAllByRole("textbox", { name: "Search commands or shortcuts" })).toHaveLength(
      1,
    );
  });
  it("shows and inserts @section presets and treats bare section fields as literal text", () => {
    render(<SettingsPage />);
    const input = screen.getByRole("textbox", { name: "Search settings" }) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Filter presets" }));
    expect(screen.getByText("@section:")).toBeTruthy();
    expect(screen.queryByText("@section:network")).toBeNull();
    fireEvent.click(screen.getByText("@section:").closest("button")!);
    expect(input.value).toBe("@section:");
    fireEvent.change(input, { target: { value: "@section:network" } });
    expect(screen.getByRole("region", { name: "Network & proxies" })).toBeTruthy();
    fireEvent.change(input, { target: { value: "section:network" } });
    expect(screen.queryByRole("region", { name: "Network & proxies" })).toBeNull();
  });
  it("clears the typed modified qualifier when unchecking an already-enabled checkbox", () => {
    useSettings.setState({ settings: { ...defaults, monoFontSize: 18 } });
    render(<SettingsPage />);
    const checkbox = screen.getByRole("checkbox", { name: /modified/i });
    fireEvent.click(checkbox);
    fireEvent.change(screen.getByRole("textbox", { name: "Search settings" }), {
      target: { value: "@is:modified" },
    });
    fireEvent.click(checkbox);
    expect((checkbox as HTMLInputElement).checked).toBe(false);
    expect(
      (screen.getByRole("textbox", { name: "Search settings" }) as HTMLInputElement).value,
    ).toBe("");
  });
  it("defaults bandwidth limits to unlimited and keeps them available without optimization", () => {
    useNavigation.setState({ settingsSection: "files" });
    render(<SettingsPage />);
    const upload = row("transferUploadLimitKib").getByRole("spinbutton") as HTMLInputElement;
    const download = row("transferDownloadLimitKib").getByRole("spinbutton") as HTMLInputElement;
    expect(upload.value).toBe("0");
    expect(download.value).toBe("0");
    fireEvent.click(row("transferOptimization").getByRole("switch"));
    expect(upload.disabled).toBe(false);
    expect(download.disabled).toBe(false);
    fireEvent.change(upload, { target: { value: "512" } });
    fireEvent.keyDown(upload, { key: "Enter" });
    expect(update).toHaveBeenCalledWith({ transferUploadLimitKib: 512 });
  });

  it("groups transfer optimization settings with automatic choices and disables overrides when off", async () => {
    useNavigation.setState({ settingsSection: "files" });
    render(<SettingsPage />);
    expect(document.querySelector('[data-settings-group="transfers"]')).toBeTruthy();
    const compression = row("transferCompression").getByRole("switch");
    expect(compression.getAttribute("aria-checked")).toBe("true");
    expect(row("transferOptimization").getByRole("switch").getAttribute("aria-checked")).toBe(
      "true",
    );
    const concurrency = row("transferConcurrency").getByRole("button", {
      name: "Concurrent segments",
    });
    expect(concurrency.textContent).toContain("Automatic");
    fireEvent.click(concurrency);
    expect(screen.getByRole("option", { name: "Automatic" })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("option", { name: "4" })));
    expect(update).toHaveBeenLastCalledWith({ transferConcurrency: 4 });
    await act(async () => fireEvent.click(row("transferOptimization").getByRole("switch")));
    expect(compression.hasAttribute("disabled")).toBe(true);
    expect(
      row("transferConcurrency")
        .getByRole("button", { name: "Concurrent segments" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      row("transferChunkKib")
        .getByRole("button", { name: "Segment size" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      row("transferRequests")
        .getByRole("button", { name: "SFTP requests per segment" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(useSettings.getState().settings.transferConcurrency).toBe(4);
  });
  it("offers direct host connection with an enabled default and persists turning it off", async () => {
    useNavigation.setState({ settingsSection: "workspace" });
    render(<SettingsPage />);
    const toggle = row("hostDirectConnect").getByRole("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(update).toHaveBeenLastCalledWith({ hostDirectConnect: false });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });
  it.each(["windows", "linux", "macos"])(
    "shows the background Dock preference only on macOS (%s)",
    async (os) => {
      const platformDefaults = createDefaultSettings(os);
      useSettings.setState({
        settings: platformDefaults,
        info: { os, defaultSettings: platformDefaults } as AppInfo,
      });
      render(<SettingsPage />);
      expect(Boolean(document.querySelector('[data-setting="closeToTray"]'))).toBe(os !== "macos");
      if (os !== "macos") {
        expect(document.querySelector('[data-setting="showDockIconInBackground"]')).toBeNull();
        return;
      }
      const toggle = row("showDockIconInBackground").getByRole("switch");
      expect(toggle.getAttribute("aria-checked")).toBe("false");
      await act(async () => fireEvent.click(toggle));
      expect(update).toHaveBeenLastCalledWith({ showDockIconInBackground: true });
      expect(toggle.getAttribute("aria-checked")).toBe("true");
      await act(async () => fireEvent.click(row("showDockIconInBackground").getByRole("button")));
      expect(update).toHaveBeenLastCalledWith({ showDockIconInBackground: false });
    },
  );

  it("places the labelled terminal preview inside display settings and navigates to that parent", async () => {
    installGeometry(document);
    useNavigation.setState({ settingsSection: "terminal" });
    await act(async () => {
      render(<SettingsPage />);
    });
    const category = screen
      .getByRole("heading", { name: "Terminal", level: 2 })
      .closest("section")!;
    const rendering = screen.getByRole("heading", {
      name: "Display and rendering",
      level: 3,
    }).parentElement!;
    const preview = screen.getByRole("group", { name: "Terminal preview" });
    expect(category.contains(rendering)).toBe(true);
    expect(rendering.contains(preview)).toBe(true);
    expect(
      within(preview).getByRole("heading", { name: "Terminal preview", level: 4 }),
    ).toBeTruthy();
    expect(preview.getAttribute("aria-describedby")).toBeTruthy();
    expect(
      document.getElementById(preview.getAttribute("aria-describedby")!)?.textContent,
    ).toContain("line spacing");
    expect(rendering.querySelector('[data-setting="terminalLineHeight"]')).toBeTruthy();
    expect(rendering.querySelector('[data-setting="terminalCursorStyle"]')).toBeNull();
    const scroll = vi.fn();
    rendering.scrollIntoView = scroll;
    positions[rendering.id] = 320;
    rendering.style.scrollMarginTop = "12px";
    const scroller = document.querySelector(".settings__body")!;
    scroller.scrollTop = 90;
    fireEvent.click(screen.getByRole("button", { name: "Display and rendering" }));
    expect(scroller.scrollTop).toBe(308);
    expect(scroll).not.toHaveBeenCalled();
    expect(useNavigation.getState().settingsSection).toBe("terminal");
  });

  it("keeps terminal search and modified-only results focused on matching preferences", async () => {
    useSettings.setState({ settings: { ...defaults, terminalLineHeight: 1.5 } });
    useNavigation.setState({ settingsSection: "terminal" });
    render(<SettingsPage />);
    const search = screen.getByRole("textbox", { name: "Search settings" });
    fireEvent.change(search, { target: { value: "显示与渲染" } });
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Display and rendering", level: 3 })).toBeTruthy();
      expect(row("terminalLineHeight")).toBeTruthy();
      expect(row("terminalRenderer")).toBeTruthy();
    });
    expect(screen.queryByRole("group", { name: "Terminal preview" })).toBeNull();
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByRole("group", { name: "Terminal preview" })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(document.querySelectorAll("[data-setting]")).toHaveLength(1);
    expect(row("terminalLineHeight")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Terminal preview" })).toBeNull();
  });

  it("keeps related settings in inline groups and navigates within the current category", () => {
    installGeometry(document);
    useNavigation.setState({ settingsSection: "files" });
    render(<SettingsPage />);
    const preloading = screen.getByRole("heading", { name: "Preloading", level: 3 }).parentElement!;
    expect(preloading.querySelector('[data-setting="preloadDirs"]')).toBeTruthy();
    expect(preloading.querySelector('[data-setting="preloadCount"]')).toBeTruthy();
    expect(preloading.querySelector('[data-setting="filesSortBy"]')).toBeNull();
    const scroll = vi.fn();
    preloading.scrollIntoView = scroll;
    positions[preloading.id] = 450;
    fireEvent.click(screen.getByRole("button", { name: "Preloading" }));
    expect(scroll).not.toHaveBeenCalled();
    expect(useNavigation.getState().settingsSection).toBe("files");
    expect(document.querySelectorAll(".settings-section")).toHaveLength(1);
    const body = document.querySelector(".settings__body")!;
    expect(body.scrollTop).toBe(450);
    body.scrollTop = 400;
    fireEvent.click(screen.getByRole("button", { name: "Appearance" }));
    expect(body.scrollTop).toBe(0);
    expect(screen.getByRole("heading", { name: "Typography", level: 3 })).toBeTruthy();
  });
});
