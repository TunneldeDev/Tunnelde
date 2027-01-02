import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { SettingsPage } from "@/features/settings/SettingsPage";
import {
  UpdateSourceUrl,
  UpdateStatus,
  validUpdateSource,
} from "@/features/settings/updates/UpdateSettings";
import { UpdatePill } from "@/components/layout/status/UpdatePill";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import type { AppInfo, SettingsPatch, UpdateState } from "@/lib/api/types";
import { useSettings } from "@/store/preferences/settings";
import { useNavigation } from "@/store/workspace/navigation";
import { useWorkspace } from "@/store/workspace";
import { useUpdates } from "@/store/updates";

const mock = vi.hoisted(() => ({
  check: vi.fn(),
  install: vi.fn(),
  skip: vi.fn(),
  openReleasePage: vi.fn(),
  loadHistory: vi.fn(),
  native: true,
}));
vi.mock("@/lib/api/ipc", () => ({
  isTauri: () => mock.native,
  api: { openReleasePage: mock.openReleasePage },
}));
vi.mock("@/features/terminal/components/TerminalPreview", () => ({ TerminalPreview: () => null }));
vi.mock("@/features/settings/profiles/SettingsProfiles", () => ({ SettingsProfiles: () => null }));

const defaults = createDefaultSettings("windows");
const update = vi.fn(async (patch: SettingsPatch) => {
  useSettings.setState((store) => ({ settings: { ...store.settings, ...patch } }));
  return true;
});
function state(patch: Partial<UpdateState> = {}): UpdateState {
  return {
    phase: "available",
    currentVersion: "0.26.1",
    channel: "stable",
    source: "github",
    sourceUrl: "",
    version: "0.26.2",
    notes: "## Fixes\n\n- Reconnect terminals.",
    publishedAt: 1000,
    progress: null,
    contentLength: null,
    error: null,
    lastChecked: 2000,
    available: true,
    autoInstall: true,
    unsupportedReason: null,
    downloadUrl: null,
    skipped: false,
    ...patch,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  mock.native = true;
  mock.openReleasePage.mockResolvedValue(undefined);
  await i18n.changeLanguage("en-US");
  useSettings.setState({
    settings: { ...defaults },
    info: { version: "0.26.1", os: "windows", defaultSettings: defaults } as AppInfo,
    ready: true,
    saving: false,
    error: null,
    update,
  });
  useUpdates.setState({
    state: null,
    busy: false,
    check: mock.check,
    install: mock.install,
    skip: mock.skip,
    history: null,
    loadHistory: mock.loadHistory,
  });
  useNavigation.setState({ settingsSection: "updates" });
  useWorkspace.getState().hydrate([]);
});

describe("updates inside settings", () => {
  it("keeps rollback offers in Settings without a status-bar update notification", () => {
    useUpdates.setState({
      state: state({ currentVersion: "3.0.0", rollback: true, checkId: "check" }),
    });
    render(
      <>
        <UpdateStatus />
        <UpdatePill />
      </>,
    );
    expect(screen.getByRole("button", { name: "Roll back to v0.26.2" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Version 0.26.2 is available" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip this version" })).toBeNull();
    expect(mock.install).not.toHaveBeenCalled();
  });

  it("keeps quota and fallback errors separate and opens existing proxy settings and output", () => {
    useUpdates.setState({
      state: state({
        phase: "error",
        available: false,
        error: "updates.sourcesUnavailable",
        sourceErrors: [
          {
            source: "github-api",
            reason: "updates.rateLimited",
            status: 403,
            retryAt: 1_800_000_000_000,
          },
          { source: "github-public-feed", reason: "updates.timeout", status: null, retryAt: null },
        ],
      }),
    });
    render(<UpdateStatus />);
    const details = screen.getByLabelText("Update connection details");
    expect(within(details).getByText("GitHub API")).toBeTruthy();
    expect(within(details).getByText("Public release feed")).toBeTruthy();
    expect(within(details).getByText("HTTP 403")).toBeTruthy();
    expect(within(details).getByText(/Rate limit retry time:/)).toBeTruthy();
    expect(within(details).getByText(i18n.t("updates.rateLimited"))).toBeTruthy();
    expect(within(details).getByText(i18n.t("updates.timeout"))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Configure update proxy" }));
    expect(useNavigation.getState().settingsSection).toBe("network");
    fireEvent.click(screen.getByRole("button", { name: "Open output logs" }));
    expect(useWorkspace.getState().tabs.some((tab) => tab.id === "sidebar:output")).toBe(true);
    expect(useWorkspace.getState().layout.kind).toBe("split");
    expect(
      (screen.getByRole("button", { name: "Check for updates" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("localizes failure details and hides them when the selected channel changes", async () => {
    await i18n.changeLanguage("zh-CN");
    useUpdates.setState({
      state: state({
        phase: "error",
        available: false,
        error: "updates.sourcesUnavailable",
        sourceErrors: [
          { source: "github-api", reason: "updates.sourceUnavailable", status: 502, retryAt: null },
          {
            source: "github-release",
            reason: "updates.connectionFailed",
            status: null,
            retryAt: null,
          },
        ],
      }),
    });
    render(<UpdateStatus />);
    const details = screen.getByLabelText("更新连接详情");
    expect(within(details).getByText("发布更新清单")).toBeTruthy();
    expect(within(details).getByText("HTTP 502")).toBeTruthy();
    expect(within(details).queryByText(/限流重试时间/)).toBeNull();
    expect(within(details).getByText(i18n.t("updates.connectionFailed"))).toBeTruthy();
    act(() => useSettings.setState({ settings: { ...defaults, updateChannel: "beta" } }));
    expect(screen.queryByLabelText("更新连接详情")).toBeNull();
  });

  it("offers only Stable and Beta channels and persists the selection", async () => {
    render(<SettingsPage />);
    const row = within(document.querySelector('[data-setting="updateChannel"]') as HTMLElement);
    fireEvent.click(row.getByRole("button", { name: "Update channel" }));
    expect(screen.getByRole("option", { name: "Stable" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Public beta (Beta)" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Nightly|Development/ })).toBeNull();
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.click(screen.getByRole("option", { name: "Public beta (Beta)" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ updateChannel: "beta" }));
    expect(useSettings.getState().settings.updateChannel).toBe("beta");
    expect(document.querySelector(".settings-update__channel")?.textContent).toBe(
      "Public beta (Beta)",
    );
  });

  it("checks inline without opening another page and exposes channel and source preferences", () => {
    render(<SettingsPage />);
    expect(screen.getByText("v0.26.1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(mock.check).toHaveBeenCalledExactlyOnceWith(true);
    expect(useWorkspace.getState().tabs).toEqual([]);
    expect(document.querySelector('[data-setting="updateChannel"]')).toBeTruthy();
    expect(document.querySelector('[data-setting="updateSource"]')).toBeTruthy();
    expect(document.querySelector('[data-setting="updateCheckInterval"]')).toBeTruthy();
    expect(document.querySelector('[data-setting="updateSourceUrl"]')).toBeNull();
  });

  it("routes notification clicks to the existing settings tab", () => {
    useUpdates.setState({ state: state() });
    useWorkspace.getState().openPage("settings");
    useNavigation.setState({ settingsSection: "general" });
    render(<UpdatePill />);
    const button = screen.getByRole("button", { name: "Version 0.26.2 is available" });
    expect(button.title).toBe("Version 0.26.2 is available");
    expect(button.textContent).toBe("0.26.2");
    expect(button.classList.contains("statusbar__link")).toBe(true);
    expect(button.classList.contains("statusbar__panel-button")).toBe(true);
    fireEvent.click(button);
    expect(useWorkspace.getState().tabs.map((tab) => tab.kind)).toEqual(["settings"]);
    expect(useNavigation.getState().settingsSection).toBe("updates");
  });

  it("announces the target version in the current locale and hides a skipped offer", async () => {
    await i18n.changeLanguage("zh-CN");
    useUpdates.setState({ state: state() });
    render(<UpdatePill />);
    expect(screen.getByRole("button", { name: "发现新版本 0.26.2" })).toBeTruthy();
    act(() => useUpdates.setState({ state: state({ skipped: true }) }));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders collapsible Markdown notes and offers installation even after skipping a notification", async () => {
    useUpdates.setState({ state: state({ skipped: true }) });
    render(<UpdateStatus />);
    const details = screen.getByText("Release notes · v0.26.1 → v0.26.2").closest("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("h2")).toBeNull();
    details.open = true;
    fireEvent(details, new Event("toggle"));
    await act(() => vi.dynamicImportSettled());
    expect(details.querySelector("h2")?.textContent).toBe("Fixes");
    expect(mock.loadHistory).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Download and install" }));
    expect(mock.install).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Skip this version" })).toBeNull();
  });

  it("invalidates old update actions and notifications when channels or sources change", () => {
    useUpdates.setState({ state: state() });
    render(
      <>
        <UpdateStatus />
        <UpdatePill />
      </>,
    );
    expect(screen.getByRole("button", { name: "Download and install" })).toBeTruthy();
    act(() => useSettings.setState({ settings: { ...defaults, updateChannel: "beta" } }));
    expect(screen.queryByRole("button", { name: "Download and install" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Version 0.26.2 is available" })).toBeNull();
    act(() => useSettings.setState({ settings: { ...defaults, updateSource: "custom" } }));
    expect(
      (screen.getByRole("button", { name: "Check for updates" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("disables competing actions during downloading and handles unknown sizes without displaying zero percent", () => {
    useUpdates.setState({ state: state({ phase: "downloading", progress: 4096 }), busy: true });
    render(<UpdateStatus />);
    expect(screen.getByRole("progressbar").hasAttribute("aria-valuenow")).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("4");
    expect(screen.getByRole("status").textContent).not.toContain("0%");
    expect(
      (screen.getByRole("button", { name: "Check for updates" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Download and install" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("locks channel and source controls during an installation", () => {
    useUpdates.setState({ state: state({ phase: "downloading" }), busy: true });
    render(<SettingsPage />);
    expect(
      (
        within(document.querySelector('[data-setting="updateChannel"]') as HTMLElement).getByRole(
          "button",
          { name: "Update channel" },
        ) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        within(document.querySelector('[data-setting="updateSource"]') as HTMLElement).getByRole(
          "button",
          { name: "Update source" },
        ) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("explains a non-writable Mac installation and keeps manual download available", () => {
    useUpdates.setState({
      state: state({ autoInstall: false, unsupportedReason: "location" }),
    });
    render(<UpdateStatus />);
    expect(
      screen.getByText("Move Tunnelde to a writable Applications folder before installing updates"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download manually" }));
    expect(mock.openReleasePage).toHaveBeenCalled();
    expect(mock.install).not.toHaveBeenCalled();
  });

  it("shows real percentage progress and manual updates for platforms without automatic installation", () => {
    useUpdates.setState({
      state: state({ phase: "downloading", progress: 50, contentLength: 100 }),
      busy: true,
    });
    const { rerender } = render(<UpdateStatus />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
    act(() =>
      useUpdates.setState({
        state: state({ autoInstall: false, unsupportedReason: "unsigned" }),
        busy: false,
      }),
    );
    rerender(<UpdateStatus />);
    expect(screen.queryByRole("button", { name: "Download and install" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Download manually" }));
    expect(mock.openReleasePage).toHaveBeenCalledOnce();
  });

  it("keeps source typing local until a valid URL is applied", async () => {
    useSettings.setState({ settings: { ...defaults, updateSource: "custom" } });
    render(<UpdateSourceUrl onReset={vi.fn()} />);
    const input = screen.getByRole("textbox", { name: "Custom source URL" });
    fireEvent.change(input, { target: { value: "http://mirror.example.com/{channel}.json" } });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(update).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "https://mirror.example.com/{channel}.json" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        updateSourceUrl: "https://mirror.example.com/{channel}.json",
      }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["https://example.com/{channel}/latest.json", true],
    ["http://example.com/{channel}.json", false],
    ["https://user:password@example.com/{channel}.json", false],
    ["https://{channel}.example.com/stable.json", false],
    ["https://{channel}.example.com/tunnelde-update-channel/latest.json", false],
    ["https://example.com/latest.json?channel={channel}", false],
    ["https://example.com/{channel}/{channel}.json", false],
    ["https://example.com/{channel}/{target}.json", false],
    ["https://example.com/{channel}.json#fragment", false],
  ])("validates custom source %s", (value, valid) => expect(validUpdateSource(value)).toBe(valid));
});
