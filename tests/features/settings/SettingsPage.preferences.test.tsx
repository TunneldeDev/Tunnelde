import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { applicationLocales } from "@/i18n/locales";
import { SettingsPage } from "@/features/settings/SettingsPage";
import { NumberPreference } from "@/features/settings/NumberPreference";
import { SETTINGS_CATALOG } from "@/features/settings/catalog";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import { MONITOR_WINDOWS, monitorRangeKey } from "@/lib/monitor/ranges";
import type { AppInfo, SettingsPatch } from "@/lib/api/types";
import { useSettings } from "@/store/preferences/settings";
import { useNavigation } from "@/store/workspace/navigation";
import { useDialogs } from "@/store/ui/dialogs";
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
  it("opens the update color by translated name or API path and restores accent inheritance", async () => {
    const colors = { statusBar: "#181818", success: "#3ddc97" };
    useSettings.setState({ settings: { ...defaults, accent: "#0078d4", colors } });
    render(<SettingsPage />);
    const search = screen.getByRole("textbox", { name: "Search settings" });
    const queries = [
      "更新提示",
      "颜色 更新提示",
      "状态与提示 更新提示",
      "appearance.colors.updateAvailable",
    ];
    for (const value of queries) {
      fireEvent.change(search, { target: { value } });
      const picker = await screen.findByRole("button", { name: "Update notification" });
      expect(picker.closest("details")?.open).toBe(true);
      expect(picker.textContent).toBe("#0078D4");
      expect(document.querySelector('[data-setting="colors"] .settings-reset')).toBeNull();
      expect(document.querySelectorAll("[data-color-region]")).toHaveLength(1);
    }
    fireEvent.click(row("colors").getByRole("button", { name: "Update notification" }));
    fireEvent.change(screen.getByRole("textbox", { name: "HEX" }), {
      target: { value: "#bbedff" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(update).toHaveBeenCalledExactlyOnceWith({
      colors: { ...colors, updateAvailable: "#bbedff" },
    });
    const resetLabel = i18n.t("settings.restoreOne", { name: "Update notification" });
    fireEvent.click(row("colors").getByRole("button", { name: resetLabel }));
    expect(update).toHaveBeenLastCalledWith({ colors });
    expect(row("colors").getByText("Follow accent")).toBeTruthy();
    expect(row("colors").getByRole("button", { name: "Update notification" }).textContent).toBe(
      "#0078D4",
    );
  });

  it("searches group names in every application language and retains each matching setting once", () => {
    render(<SettingsPage />);
    const search = screen.getByRole("textbox", { name: "Search settings" });
    for (const language of applicationLocales) {
      const value = i18n.getFixedT(language)("settings.groups.preloading");
      fireEvent.change(search, { target: { value } });
      const keys = [...document.querySelectorAll<HTMLElement>("[data-setting]")].map(
        (element) => element.dataset.setting,
      );
      expect(new Set(keys).size, language).toBe(keys.length);
      expect(keys, language).toEqual(expect.arrayContaining(["preloadDirs", "preloadCount"]));
      expect(row("preloadDirs")).toBeTruthy();
      expect(row("preloadCount")).toBeTruthy();
      expect(screen.getByRole("heading", { name: "Preloading", level: 3 })).toBeTruthy();
    }
  });

  it("catalogs every editable preference once with translated labels", () => {
    const keys = SETTINGS_CATALOG.map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(
      Object.keys(defaults)
        // Retired inspector fields remain in the frozen preferences API only.
        .filter(
          (key) =>
            !["lastUpdateCheck", "skippedVersion", "rightPanel", "rightPanelWidth"].includes(key),
        )
        .sort(),
    );
    for (const language of applicationLocales) {
      for (const item of SETTINGS_CATALOG) {
        expect(i18n.exists(item.label, { lng: language }), item.label).toBe(true);
        if (item.hint) expect(i18n.exists(item.hint, { lng: language }), item.hint).toBe(true);
        for (const option of item.options ?? []) {
          if (!option.literal)
            expect(i18n.exists(option.label, { lng: language }), option.label).toBe(true);
        }
      }
    }
  });

  it("configures enhanced clipboard and restores its defaults from the terminal group", async () => {
    useNavigation.setState({ settingsSection: "terminal" });
    render(<SettingsPage />);
    const group = within(document.querySelector<HTMLElement>('[data-settings-group="clipboard"]')!);
    const toggle = group.getByRole("switch", { name: "Enhanced terminal clipboard" });
    const path = () => group.getByRole("textbox", { name: "Remote upload directory" });
    const restorePath = () => group.getByRole("button", { name: "Reset Remote upload directory" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(path()).toHaveProperty("value", "/tmp/tunnelde-clipboard");
    fireEvent.change(path(), { target: { value: "/tmp/../cache" } });
    expect(group.getByRole("alert").textContent).toContain("absolute path");
    expect(path().getAttribute("aria-describedby")).toContain(group.getByRole("alert").id);
    fireEvent.keyDown(path(), { key: "Enter" });
    expect(update).not.toHaveBeenCalled();
    fireEvent.keyDown(path(), { key: "Escape" });
    expect(group.queryByRole("alert")).toBeNull();
    expect(path()).toHaveProperty("value", "/tmp/tunnelde-clipboard");

    const uploadedTo = "/缓存/client's files";
    fireEvent.change(path(), { target: { value: uploadedTo } });
    fireEvent.keyDown(path(), { key: "Enter", isComposing: true });
    expect(update).not.toHaveBeenCalled();
    await act(async () => fireEvent.keyDown(path(), { key: "Enter" }));
    expect(update).toHaveBeenLastCalledWith({ terminalClipboardUploadDirectory: uploadedTo });
    fireEvent.click(toggle);
    expect(update).toHaveBeenLastCalledWith({ terminalEnhancedClipboard: false });
    fireEvent.click(restorePath());
    expect(update).toHaveBeenLastCalledWith({
      terminalClipboardUploadDirectory: "/tmp/tunnelde-clipboard",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.change(path(), { target: { value: "/stale-draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset category" }));
    const dialog = useDialogs.getState().dialog;
    if (dialog.kind !== "confirm") throw new Error("Missing reset confirmation");
    await act(async () => dialog.onConfirm());
    expect(path()).toHaveProperty("value", "/tmp/tunnelde-clipboard");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("discovers the dedicated shortcuts editor through settings search and navigation", () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: i18n.t("shortcuts.title") }));
    expect(document.querySelector('[data-setting="keyboardShortcuts"]')).not.toBeNull();
    expect(screen.getByRole("textbox", { name: "Search commands or shortcuts" })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Search settings" }), {
      target: { value: "keyboardShortcuts" },
    });
    expect(document.querySelector('[data-setting="keyboardShortcuts"]')).not.toBeNull();
    expect(document.querySelector('[data-setting="theme"]')).toBeNull();
  });

  it("searches Chinese and English across categories and raw preference names", async () => {
    render(<SettingsPage />);
    const search = screen.getByRole("textbox", { name: "Search settings" });
    fireEvent.change(search, { target: { value: "灵敏度" } });
    await waitFor(() => expect(row("terminalScrollSensitivity")).toBeTruthy());
    expect(document.querySelector('[data-setting="language"]')).toBeNull();
    fireEvent.change(search, { target: { value: "editorWordWrap" } });
    expect(row("editorWordWrap")).toBeTruthy();
    fireEvent.change(search, { target: { value: "terminal background" } });
    expect(row("colors").getByRole("button", { name: "Terminal background" })).toBeTruthy();
    fireEvent.change(search, { target: { value: "终端背景" } });
    expect(row("colors")).toBeTruthy();
    fireEvent.change(search, { target: { value: "zzzz-no-setting" } });
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("compares modified preferences with native platform defaults and resets just one", () => {
    useSettings.setState({ settings: { ...defaults, monoFontSize: 18, filesShowHidden: true } });
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(document.querySelectorAll("[data-setting]").length).toBe(2);
    fireEvent.click(row("monoFontSize").getByRole("button"));
    expect(update).toHaveBeenLastCalledWith({ monoFontSize: 14 });
    expect(useSettings.getState().settings.filesShowHidden).toBe(true);
    expect(document.querySelector('[data-setting="monoFontSize"]')).toBeNull();
    expect(document.querySelector('[data-setting="titleBarStyle"]')).toBeNull();
  });

  it("confirms category reset and preserves preferences from other categories", async () => {
    useSettings.setState({ settings: { ...defaults, filesShowHidden: true, monoFontSize: 18 } });
    useNavigation.setState({ settingsSection: "files" });
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: "Reset category" }));
    expect(update).not.toHaveBeenCalled();
    const dialog = useDialogs.getState().dialog;
    expect(dialog.kind).toBe("confirm");
    if (dialog.kind !== "confirm") throw new Error("Missing confirmation");
    await act(async () => {
      await dialog.onConfirm();
    });
    expect(useSettings.getState().settings.filesShowHidden).toBe(false);
    expect(useSettings.getState().settings.monoFontSize).toBe(18);
    expect(Object.keys(update.mock.calls[0]![0])).toEqual(
      SETTINGS_CATALOG.filter((item) => item.section === "files").map((item) => item.key),
    );
  });

  it("ignores equivalent color maps in the modified filter and resets colors as one preference", () => {
    useSettings.setState({ settings: { ...defaults, colors: {} } });
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(document.querySelectorAll("[data-setting]").length).toBe(0);
    act(() => useSettings.setState({ settings: { ...defaults, colors: { sidebar: "#123456" } } }));
    const colorsRow = document.querySelector('[data-setting="colors"]')!;
    const aggregateReset = colorsRow.querySelector<HTMLButtonElement>(
      ".settings-row__control .settings-reset",
    )!;
    fireEvent.click(aggregateReset);
    expect(update).toHaveBeenLastCalledWith({ colors: {} });
    expect(document.querySelectorAll("[data-setting]").length).toBe(0);
  });

  it("saves region colors once on Apply, merges the latest map, and deletes just one override on reset", () => {
    useSettings.setState({ settings: { ...defaults, colors: { sidebar: "#123456" } } });
    useNavigation.setState({ settingsSection: "appearance" });
    render(<SettingsPage />);
    fireEvent.click(row("colors").getByText(i18n.t("themes.customize")));
    fireEvent.click(row("colors").getByRole("button", { name: "Sidebar" }));
    fireEvent.change(screen.getByRole("textbox", { name: "HEX" }), {
      target: { value: "#abcdef" },
    });
    expect(update).not.toHaveBeenCalled();
    act(() =>
      useSettings.setState({
        settings: { ...defaults, colors: { sidebar: "#123456", editor: "#654321" } },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(update).toHaveBeenCalledExactlyOnceWith({
      colors: { sidebar: "#abcdef", editor: "#654321" },
    });
    fireEvent.click(row("colors").getByRole("button", { name: "Reset Sidebar" }));
    expect(update).toHaveBeenLastCalledWith({ colors: { editor: "#654321" } });
  });

  it("updates inherited region chips immediately when the system color scheme changes", () => {
    let light = false;
    const listeners = new Set<() => void>();
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn(
      () =>
        ({
          get matches() {
            return light;
          },
          addEventListener: (_event: string, callback: () => void) => listeners.add(callback),
          removeEventListener: (_event: string, callback: () => void) => listeners.delete(callback),
        }) as unknown as MediaQueryList,
    );
    try {
      useNavigation.setState({ settingsSection: "appearance" });
      const view = render(<SettingsPage />);
      fireEvent.click(row("colors").getByText(i18n.t("themes.customize")));
      const trigger = row("colors").getByRole("button", { name: "Terminal background" });
      expect(trigger.textContent).toContain("#080C14");
      act(() => {
        light = true;
        listeners.forEach((callback) => callback());
      });
      expect(trigger.textContent).toContain("#F3F6F8");
      view.unmount();
      expect(listeners.size).toBe(0);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("restores theme inheritance when Reset color is applied inside the region picker", () => {
    useSettings.setState({
      settings: { ...defaults, colors: { sidebar: "#123456", editor: "#654321" } },
    });
    useNavigation.setState({ settingsSection: "appearance" });
    render(<SettingsPage />);
    fireEvent.click(row("colors").getByText(i18n.t("themes.customize")));
    fireEvent.click(row("colors").getByRole("button", { name: "Sidebar" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset color" }));
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(update).toHaveBeenCalledExactlyOnceWith({ colors: { editor: "#654321" } });
  });

  it("disables prefetch count while prefetch is off", () => {
    useSettings.setState({ settings: { ...defaults, preloadDirs: false } });
    useNavigation.setState({ settingsSection: "files" });
    render(<SettingsPage />);
    expect((row("preloadCount").getByRole("spinbutton") as HTMLInputElement).disabled).toBe(true);
  });

  it("clears invalid numeric drafts even when a category reset leaves that value unchanged", async () => {
    useSettings.setState({ settings: { ...defaults, theme: "dark" } });
    useNavigation.setState({ settingsSection: "appearance" });
    render(<SettingsPage />);
    const input = row("monoFontSize").getByRole("spinbutton");
    const description = input.getAttribute("aria-describedby");
    expect(document.getElementById(description!)?.textContent).toContain("10–32");
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.blur(input);
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset category" }));
    const dialog = useDialogs.getState().dialog;
    if (dialog.kind !== "confirm") throw new Error("Missing confirmation");
    await act(async () => {
      await dialog.onConfirm();
    });
    expect((row("monoFontSize").getByRole("spinbutton") as HTMLInputElement).value).toBe("14");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retains CSS drafts across category switches and later edits during a pending save", async () => {
    useNavigation.setState({ settingsSection: "advanced" });
    let finish!: (ok: boolean) => void;
    update.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    render(<SettingsPage />);
    const customCss = screen.getByRole("textbox", { name: "Custom CSS" });
    expect(customCss.classList.contains("td-code-editor")).toBe(true);
    fireEvent.change(customCss, {
      target: { value: ":root { --test: blue; }" },
    });
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Settings" })).getByRole("button", {
        name: "General",
      }),
    );
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Settings" })).getByRole("button", {
        name: "Advanced",
      }),
    );
    expect(
      (screen.getByRole("textbox", { name: "Custom CSS" }) as HTMLTextAreaElement).value,
    ).toContain("blue");
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Custom CSS" }), {
      target: { value: ":root { --test: red; }" },
    });
    await act(async () => finish(true));
    expect(
      (screen.getByRole("textbox", { name: "Custom CSS" }) as HTMLTextAreaElement).value,
    ).toContain("red");
    expect(update).toHaveBeenCalledWith({ userCss: ":root { --test: blue; }" });
  });

  it("requires confirmation before resetting all preferences", async () => {
    useNavigation.setState({ settingsSection: "advanced" });
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: "Reset all settings" }));
    expect(reset).not.toHaveBeenCalled();
    const dialog = useDialogs.getState().dialog;
    if (dialog.kind !== "confirm") throw new Error("Missing confirmation");
    await act(async () => {
      await dialog.onConfirm();
    });
    expect(reset).toHaveBeenCalledTimes(1);
  });
});

describe("numeric preference drafts", () => {
  it("does not save partial/invalid input; Enter and blur commit complete values", () => {
    const onChange = vi.fn();
    render(<NumberPreference value={14} min={10} max={32} label="Font" onChange={onChange} />);
    const input = screen.getByRole("spinbutton");
    fireEvent.change(input, { target: { value: "1" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "18" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(18);
    fireEvent.change(input, { target: { value: "20" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(20);
  });

  it("Escape discards a draft and external reset clears invalid text", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <NumberPreference value={18} min={10} max={32} label="Font" onChange={onChange} />,
    );
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.blur(input);
    rerender(<NumberPreference value={14} min={10} max={32} label="Font" onChange={onChange} />);
    expect(input.value).toBe("14");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(input, { target: { value: "20" } });
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.blur(input);
    expect(input.value).toBe("14");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("rejects excessive decimal precision without silently rounding", () => {
    const onChange = vi.fn();
    render(
      <NumberPreference
        value={1.2}
        min={1}
        max={1.8}
        step={0.1}
        label="Line height"
        onChange={onChange}
      />,
    );
    const input = screen.getByRole("spinbutton");
    fireEvent.change(input, { target: { value: "1.25" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.change(input, { target: { value: "1.5" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(1.5);
  });
});

describe("monitoring preferences", () => {
  const select = (
    key:
      | "monitorMode"
      | "monitorBackgroundIntervalMs"
      | "monitorWindowMinutes"
      | "monitorHistoryMinutes",
  ) => row(key).getByRole<HTMLButtonElement>("button", { name: i18n.t(`settings.${key}`) });

  it("keeps the mode and interval while background sampling is disabled", () => {
    useNavigation.setState({ settingsSection: "monitor" });
    render(<SettingsPage />);
    const toggle = row("monitorBackground").getByRole("switch");
    const mode = select("monitorMode");
    const interval = select("monitorBackgroundIntervalMs");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(mode.textContent).toBe(i18n.t("settings.monitorModePanel"));
    expect(interval.textContent).toBe(i18n.t("settings.monitorFollowForeground"));
    for (const [value, label] of [
      ["keep", "settings.monitorModeKeep"],
      ["connection", "settings.monitorModeConnection"],
    ] as const) {
      fireEvent.click(mode);
      fireEvent.click(screen.getByRole("option", { name: i18n.t(label) }));
      expect(update).toHaveBeenLastCalledWith({ monitorMode: value });
    }
    fireEvent.click(interval);
    expect(screen.getAllByRole("option").map((item) => item.textContent)).toEqual([
      i18n.t("settings.monitorFollowForeground"),
      "5 seconds",
      "10 seconds",
      "30 seconds",
      "1 minute",
    ]);
    fireEvent.click(screen.getByRole("option", { name: "30 seconds" }));
    expect(update).toHaveBeenLastCalledWith({ monitorBackgroundIntervalMs: 30000 });
    fireEvent.click(toggle);
    expect(update).toHaveBeenLastCalledWith({ monitorBackground: false });
    expect(mode.disabled).toBe(true);
    expect(interval.disabled).toBe(true);
    expect(select("monitorWindowMinutes").disabled).toBe(false);
    fireEvent.click(toggle);
    expect(mode.disabled).toBe(false);
    expect(interval.disabled).toBe(false);
    expect(mode.textContent).toBe(i18n.t("settings.monitorModeConnection"));
    expect(interval.textContent).toBe("30 seconds");
  });

  it("uses the panel ranges and only offers windows covered by in-memory history", () => {
    useNavigation.setState({ settingsSection: "monitor" });
    render(<SettingsPage />);
    const windowRange = select("monitorWindowMinutes");
    const history = select("monitorHistoryMinutes");
    const labels = () => screen.getAllByRole("option").map((option) => option.textContent);
    expect(windowRange.textContent).toBe("15 minutes");
    expect(history.textContent).toBe("24 hours");
    expect(MONITOR_WINDOWS).toEqual([1, 5, 15, 30, 60, 360, 720, 1440]);
    fireEvent.click(windowRange);
    expect(labels()).toEqual(MONITOR_WINDOWS.map((value) => i18n.t(monitorRangeKey(value))));
    fireEvent.click(screen.getByRole("option", { name: "30 minutes" }));
    expect(update).toHaveBeenLastCalledWith({ monitorWindowMinutes: 30 });
    fireEvent.click(history);
    expect(labels()).toEqual(["1 hour", "6 hours", "24 hours"]);
    fireEvent.click(screen.getByRole("option", { name: "1 hour" }));
    expect(update).toHaveBeenLastCalledWith({ monitorHistoryMinutes: 60 });
    fireEvent.click(windowRange);
    expect(labels()).toEqual(["1 minute", "5 minutes", "15 minutes", "30 minutes", "1 hour"]);
  });

  it("finds monitoring options and groups in other languages and by setting ID", async () => {
    render(<SettingsPage />);
    const search = screen.getByRole("textbox", { name: "Search settings" });
    const translate = i18n.getFixedT("zh-CN");
    fireEvent.change(search, { target: { value: translate("settings.monitorModeConnection") } });
    await waitFor(() => expect(select("monitorMode")).toBeTruthy());
    fireEvent.change(search, {
      target: { value: `@section:monitor ${translate("settings.monitorCharts")}` },
    });
    expect(select("monitorWindowMinutes")).toBeTruthy();
    expect(select("monitorHistoryMinutes")).toBeTruthy();
    fireEvent.change(search, { target: { value: "monitorBackgroundIntervalMs" } });
    expect(select("monitorBackgroundIntervalMs")).toBeTruthy();
    expect(document.querySelector('[data-setting="monitorMode"]')).toBeNull();
  });
});

it("keeps command suggestions enabled separately from history and persists opting out", async () => {
  useNavigation.setState({ settingsSection: "terminal" });
  render(<SettingsPage />);
  const toggle = row("terminalCommandSuggestions").getByRole("switch");
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await act(async () => fireEvent.click(toggle));
  expect(update).toHaveBeenLastCalledWith({ terminalCommandSuggestions: false });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(row("recordTerminalHistory").getByRole("switch").getAttribute("aria-checked")).toBe(
    "false",
  );
});

it("offers default-on session cleanup and persists opting out", async () => {
  useNavigation.setState({ settingsSection: "workspace" });
  render(<SettingsPage />);
  const toggle = row("disconnectOnPanelClose").getByRole("switch");
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await act(async () => fireEvent.click(toggle));
  expect(update).toHaveBeenLastCalledWith({ disconnectOnPanelClose: false });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
});

it("searches across categories with the actual provider registered in one native panel", async () => {
  const { createPanelViewState, PanelViewStateScope } =
    await import("@/lib/panels/state/viewState");
  const controller = createPanelViewState();
  const view = render(
    <PanelViewStateScope controller={controller}>
      <SettingsPage />
    </PanelViewStateScope>,
  );
  const search = screen.getByRole<HTMLInputElement>("textbox", { name: "Search settings" });
  for (const value of ["l", "li", "lin", "line"]) {
    fireEvent.change(search, { target: { value } });
    expect(search.value).toBe(value);
  }
  expect(row("terminalLineHeight")).toBeTruthy();
  fireEvent.change(search, { target: { value: "@section:terminal,editor" } });
  expect(row("editorWordWrap")).toBeTruthy();
  await expect(controller.captureAsync()).resolves.toMatchObject({
    fields: {
      "preferences:terminal": { fields: { "preferences.selection": null } },
      "preferences:editor": { fields: { "preferences.selection": null } },
    },
  });
  fireEvent.change(search, { target: { value: "字体" } });
  expect(search.value).toBe("字体");
  fireEvent.change(search, { target: { value: "zzzzznoresults" } });
  expect(screen.getByText("No matches")).toBeTruthy();
  fireEvent.change(search, { target: { value: "" } });
  expect(screen.getByRole("textbox", { name: "Search settings" })).toBe(search);
  view.unmount();
  controller.dispose();
});
