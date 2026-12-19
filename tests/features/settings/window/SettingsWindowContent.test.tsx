import { useSecurity } from "@/features/security/api";
import { plugin as installedPlugin } from "../../../fixtures/plugins";
import type { ConfigurationSnapshot } from "@/lib/extensions/contracts/configuration/document";
import "@/i18n/i18n";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsWindowContent } from "@/features/settings/window/SettingsWindowContent";
import { SettingsDraftScope } from "@/features/settings/window/SettingsDraftScope";
import type { SettingsProjection } from "@/features/settings/window/model";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import { portableSettings } from "@/lib/prefs/profiles";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/state/viewState";
import { useWindowViews, type WindowViewRecord } from "@/lib/panels/native/windowViews";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import type { ComponentProps } from "react";
import type { PreferenceSurfaceServices } from "@/features/settings/components/PreferenceSurfaceView";
import i18n from "@/i18n/i18n";
// xterm requires real browser font/layout APIs, covered by native acceptance.
vi.mock("@/features/terminal/components/TerminalPreview", () => ({
  TerminalPreview: () => <div data-testid="terminal-preview" />,
}));
const defaults = createDefaultSettings("macos");
function projection(): SettingsProjection {
  return {
    page: {
      settings: defaults,
      defaults,
      platform: "macos",
      plugins: [],
      pluginSources: [],
      error: null,
      saving: false,
      updatesBusy: false,
      section: "general",
      settingsRequest: 9,
      shortcutRequest: 0,
    },
    profiles: {
      snapshot: portableSettings(defaults),
      profiles: [],
      selectedId: null,
      revision: "profiles",
      loading: false,
      busy: false,
      saving: false,
      error: null,
      appDialogOpen: false,
      nativeAvailable: true,
    },
    storage: {
      status: null,
      loading: false,
      busy: false,
      error: null,
      draft: [],
      nativeAvailable: true,
    },
    shortcuts: {
      definitions: [],
      plugins: [],
      overrides: {},
      rules: {},
      showDetails: false,
      saving: false,
      query: "",
      queryRequest: 0,
    },
    sources: { sources: [], configError: null, configLoading: false, ready: true },
    security: {
      state: {
        restricted: false,
        cliLocked: false,
        recoverySuggested: false,
        reason: null,
        grants: {},
      },
      ready: true,
      loading: false,
      busy: false,
      error: null,
      failure: null,
      recoveryDismissed: false,
      plugins: [],
    },
    node: {
      info: null,
      busy: null,
      error: null,
      progress: null,
      cancelling: false,
      nativeAvailable: true,
    },
    providers: { rows: [], busy: false },
    mountContributor: { value: "", candidates: [], unavailableName: "", busy: false },
    recoveryFiles: { pending: false, error: null },
    plugins: [],
    info: { version: "2.0.0", tauriVersion: "2", os: "macos", arch: "aarch64" },
    update: { state: null, busy: false, history: null },
    configurationChanges: [],
  };
}
function Provider({ children }: ComponentProps<PreferenceSurfaceServices["Provider"]>) {
  return <>{children}</>;
}
function fixture(initial?: unknown, staged = false) {
  const controller = createPanelViewState(initial);
  const record: WindowViewRecord = {
    key: crypto.randomUUID(),
    panelId: "settings-view:test",
    controller,
    staged,
    lease: { panelId: "settings-view:test", windowId: "satellite", generation: 4 },
  };
  useWindowViews.setState({ entries: new Map([[record.panelId, record]]) });
  const action = vi.fn(
    async (_lease: unknown, request: { command: { operation: string } }): Promise<unknown> =>
      request.command.operation === "recovery_owners" ? { ids: [], limited: false } : null,
  );
  const control = vi.fn(async (request: { action: string }) =>
    request.action === "readSettingsPassword" ? "retained-private" : null,
  );
  const securityRequest = vi.fn(async () => undefined);
  const client = {
    action,
    control,
    security: { request: securityRequest },
  } as unknown as PanelWindowClient;
  const data = projection();
  const display = (model = data, Presentation = Provider) => (
    <PanelViewStateScope controller={controller}>
      <SettingsDraftScope client={client} record={record}>
        <SettingsWindowContent
          client={client}
          record={record}
          model={model}
          Provider={Presentation}
        />
      </SettingsDraftScope>
    </PanelViewStateScope>
  );
  return { controller, record, data, display, action, control, securityRequest };
}
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});
describe("complete production native Settings composition", () => {
  it("projects navigation depth and routes its window edit through the exact owner", async () => {
    const f = fixture();
    const view = render(f.display());
    const field = await screen.findByRole("button", { name: "Settings navigation depth" });
    expect(field.textContent).toBe("2");
    fireEvent.click(field);
    fireEvent.click(screen.getByRole("option", { name: "Full" }));
    await waitFor(() =>
      expect(f.action).toHaveBeenCalledWith(
        f.record.lease,
        expect.objectContaining({
          command: { operation: "preference", args: [{ settingsNavigationDepth: "full" }] },
        }),
      ),
    );
    view.rerender(
      f.display({
        ...f.data,
        page: {
          ...f.data.page,
          section: "appearance",
          settings: { ...defaults, settingsNavigationDepth: "1" },
        },
      }),
    );
    const nav = screen.getByRole("navigation", { name: "Settings" });
    expect(within(nav).queryByRole("button", { name: "Typography" })).toBeNull();
    expect(document.querySelector('[data-setting="uiFontSize"]')).toBeTruthy();
  });
  it("roundtrips query after explicit navigation, without treating remount as a new request", async () => {
    const f = fixture();
    const view = render(f.display());
    const search = await screen.findByRole("textbox", { name: "Search settings" });
    fireEvent.change(search, { target: { value: "@section:editor" } });
    const capsule = await f.controller.captureAsync(new AbortController().signal);
    view.unmount();
    const restored = fixture(capsule, true);
    render(restored.display());
    expect(
      ((await screen.findByRole("textbox", { name: "Search settings" })) as HTMLInputElement).value,
    ).toBe("@section:editor");
    expect(restored.action).not.toHaveBeenCalled();
  });
  it("preserves the actual private proxy password and every ordinary draft across section changes", async () => {
    const f = fixture();
    f.data.page.section = "network";
    const view = render(f.display());
    await screen.findByRole("textbox", { name: "Search settings" });
    // Complete shared section is present, not a replacement summary.
    expect(document.querySelector(".network-settings")).toBeTruthy();
    await act(async () => {
      view.rerender(f.display({ ...f.data, page: { ...f.data.page, section: "terminal" } }));
    });
    expect(screen.getByTestId("terminal-preview")).toBeTruthy();
    const serialized = JSON.stringify(
      await f.controller.captureAsync(new AbortController().signal),
    );
    expect(serialized).not.toContain("retained-private");
    expect(f.control).toHaveBeenCalledWith(
      expect.objectContaining({ action: "writeSettingsPassword", value: "retained-private" }),
    );
  });
  it("renders plugin security, sources, runtime and recovery in the actual plugins section", async () => {
    const f = fixture();
    f.data.page.section = "plugins";
    const view = render(f.display());
    await screen.findByRole("textbox", { name: "Search settings" });
    const recovery = document.querySelector<HTMLDetailsElement>(".runner-recovery details")!;
    expect(recovery).toBeTruthy();
    fireEvent.click(recovery.querySelector("summary")!);
    await waitFor(() =>
      expect(f.action).toHaveBeenCalledWith(
        f.record.lease,
        expect.objectContaining({ command: { operation: "recovery_owners", args: [] } }),
      ),
    );
    const names = f.action.mock.calls.map(([, request]) => request.command.operation);
    expect(names).toEqual(
      expect.arrayContaining(["sources_load", "security_load", "node_load", "recovery_owners"]),
    );
    expect(document.querySelector(".network-settings")).toBeNull();
    const loads = names.filter((name) => name.endsWith("_load"));
    await act(async () =>
      view.rerender(f.display({ ...f.data, node: { ...f.data.node, error: "probe failed" } })),
    );
    expect(
      f.action.mock.calls
        .map(([, request]) => request.command.operation)
        .filter((name) => name.endsWith("_load")),
    ).toEqual(loads);
  });
});

it("preserves localized metadata in floating settings and refreshes global search without losing a draft", async () => {
  const f = fixture();
  const schema: ConfigurationSnapshot["schema"] = {
    version: 1,
    groups: [{ id: "general", title: "General" }],
    fields: [
      {
        id: "name",
        group: "general",
        title: "Display name",
        default: "original",
        schema: { type: "string", maxLength: 32 },
      },
    ],
  };
  const plugin = {
    ...installedPlugin,
    enabled: false,
    configuration: schema,
    localization: {
      version: 1 as const,
      locales: {
        "zh-CN": {
          configuration: {
            groups: { general: { title: "通用" } },
            fields: { name: { title: "配置名称" } },
          },
        },
      },
    },
  };
  f.data.page.section = "plugins";
  f.data.page.settings = { ...f.data.page.settings, settingsNavigationDepth: "3" };
  f.data.page.plugins = [plugin];
  f.data.plugins = [plugin];
  f.action.mockImplementation(async (_lease, request) => {
    if (request.command.operation === "configuration_backups") return [];
    if (request.command.operation === "configuration_get")
      return {
        schema,
        schemaDigest: "digest",
        revision: "initial",
        status: "ready",
        storedVersion: null,
        storedDigest: null,
        values: { name: "original" },
      } satisfies ConfigurationSnapshot;
    return null;
  });
  // Serialize the real projection exactly as publication sends it to the window.
  render(f.display(JSON.parse(JSON.stringify(f.data)) as SettingsProjection));
  fireEvent.click(await screen.findByRole("button", { name: "Formatter" }));
  const input = await screen.findByLabelText("Display name");
  fireEvent.change(input, { target: { value: "floating draft" } });
  await act(async () => i18n.changeLanguage("zh-CN"));
  const navigation = document.querySelector<HTMLElement>(".settings__nav-children")!;
  expect(within(navigation).getByRole("button", { name: "通用" }).dataset.navigationLevel).toBe(
    "3",
  );
  expect(screen.getByLabelText("配置名称")).toBe(input);
  const search = screen.getByRole("textbox", { name: i18n.t("settings.search") });
  fireEvent.change(search, { target: { value: "配置名称" } });
  expect(screen.getByLabelText("配置名称")).toBe(input);
  expect(input).toHaveProperty("value", "floating draft");
  expect(screen.queryByText(i18n.t("common.noResults"))).toBeNull();
  expect(f.action.mock.calls.map(([, request]) => request.command.operation)).not.toContain(
    "configuration_update",
  );
});

it("opens JSON through the native Settings owner action without a renderer-local dialog", async () => {
  const f = fixture();
  render(f.display());
  fireEvent.click(await screen.findByRole("button", { name: "Open JSON settings" }));
  await waitFor(() =>
    expect(f.action).toHaveBeenCalledWith(f.record.lease, {
      kind: "settings",
      command: { operation: "openJson", args: [] },
    }),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("renders and operates application security directly in the floating Settings section", async () => {
  useSecurity.setState({
    status: {
      mode: "unified",
      enabled: false,
      locked: false,
      generation: 1,
      policy: {
        unlock: "password",
        idleSeconds: null,
        lockOnScreen: true,
        lockOnSleep: true,
        digits: 6,
        period: 30,
        backupCount: 10,
      },
      totpEnabled: false,
      backupRemaining: 0,
      systemAvailable: false,
      migrationPending: 0,
      migrationCompleted: 0,
      migrationTarget: null,
      retryAfter: 0,
      retiredDevicePending: false,
    },
  });
  const refresh = vi.fn(async () => {});
  useSecurity.setState({ refresh });
  const f = fixture();
  f.data.page.section = "security";
  render(f.display());
  const protect = await screen.findByRole("button", { name: i18n.t("appSecurity.protectKeys") });
  expect(screen.getByRole("group", { name: i18n.t("appSecurity.storage") })).toBeTruthy();
  expect(screen.getByRole("group", { name: i18n.t("appSecurity.protection") })).toBeTruthy();
  expect(screen.getByRole("group", { name: i18n.t("appSecurity.totp") })).toBeTruthy();
  expect(screen.queryByRole("button", { name: i18n.t("appSecurity.openMain") })).toBeNull();
  await waitFor(() =>
    expect(f.action.mock.calls.map(([, request]) => request.command.operation)).toContain(
      "profile_load",
    ),
  );
  f.action.mockClear();
  fireEvent.click(protect);
  await waitFor(() =>
    expect(f.securityRequest).toHaveBeenCalledWith(f.record.lease, { action: "protectKeys" }),
  );
  expect(refresh).toHaveBeenCalled();
  expect(f.action).not.toHaveBeenCalled();
});
