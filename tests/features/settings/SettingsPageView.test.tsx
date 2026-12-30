import { useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { SettingsPageView } from "@/features/settings/SettingsPageView";
import { ApplicationIconSettingView } from "@/features/settings/components/ApplicationIconSettingView";
import { PreferenceRowView } from "@/features/settings/components/PreferenceRowView";
import type {
  SettingsPageData,
  SettingsPageServices,
} from "@/features/settings/runtime/settingsPageServices";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import { installedApplicationIcons } from "@/lib/prefs/applicationIcon";
import type { SettingsSection } from "@/store/workspace/navigation";

// The production view must be usable without evaluating main-document owners.
vi.mock("@/store/preferences/settings", () => {
  throw new Error("Settings view imported main settings owner");
});
vi.mock("@/store/workspace/navigation", () => {
  throw new Error("Settings view imported main navigation owner");
});
vi.mock("@/store/plugins", () => {
  throw new Error("Settings view imported main plugin owner");
});
vi.mock("@/store/updates", () => {
  throw new Error("Settings view imported main update owner");
});
vi.mock("@/store/ui/dialogs", () => {
  throw new Error("Settings view imported main consent owner");
});

function fixture(section: SettingsSection = "general") {
  const defaults = createDefaultSettings("windows");
  const data: SettingsPageData = {
    settings: { ...defaults },
    defaults,
    platform: "windows",
    plugins: [],
    pluginSources: [],
    error: null,
    saving: false,
    updatesBusy: false,
    section,
    settingsRequest: 0,
    shortcutRequest: 0,
  };
  const update = vi.fn<SettingsPageServices["update"]>(async () => true);
  const reset = vi.fn(async () => {});
  const confirm = vi.fn<SettingsPageServices["confirm"]>();
  const selectSection = vi.fn();
  const renderProfiles = vi.fn<SettingsPageServices["renderProfiles"]>(() => null);
  const renderSpecial = vi.fn<SettingsPageServices["renderSpecial"]>((kind, options) => (
    <div data-testid={`special-${kind}`} data-expanded={options?.expanded}>
      {options?.children}
    </div>
  ));
  const rowServices = {
    update,
    updatesBusy: false,
    renderColors: () => <div data-testid="colors" />,
    renderFileIcons: () => <div data-testid="file-icons" />,
    renderApplicationIcons: (
      props: Omit<React.ComponentProps<typeof ApplicationIconSettingView>, "icons">,
    ) => <ApplicationIconSettingView {...props} icons={installedApplicationIcons(data.plugins)} />,
  };
  const services: SettingsPageServices = {
    useData: () => data,
    useViewState<T>(_key: string, initial: T) {
      return useState(initial);
    },
    update,
    openJson: vi.fn(async () => {}),
    reset,
    confirm,
    selectSection,
    renderProfiles,
    renderSpecial,
    renderConfiguration: (props) => <div data-testid="configuration" hidden={props.hidden} />,
    renderPreferenceSurface: ({ children }) => children,
    renderProtectedRow: (props) => (
      <div data-testid="protected-row">
        <PreferenceRowView {...props} services={rowServices} />
      </div>
    ),
    fields: {
      renderTerminalPreview: () => <div data-testid="terminal-preview" />,
      renderUpdateSource: () => <div data-testid="update-source" />,
      renderHostList: () => <div data-testid="host-list" />,
      renderCss: ({ draft, onDraft }) => (
        <textarea
          aria-label="Owner CSS draft"
          value={draft ?? data.settings.userCss}
          onChange={(event) => onDraft(event.target.value)}
        />
      ),
      renderRow: (props) => <PreferenceRowView {...props} services={rowServices} />,
    },
  };
  return { data, services, update, reset, confirm, selectSection, renderProfiles, renderSpecial };
}
function setting(key: string) {
  const element = document.querySelector<HTMLElement>(`[data-setting="${key}"]`);
  if (!element) throw new Error(`Missing setting ${key}`);
  return within(element);
}
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

describe("document-local production settings renderer boundary", () => {
  it("routes edits and confirmed resets only through supplied effects", async () => {
    const owner = fixture();
    owner.data.settings.releaseWebviewInTray = !owner.data.defaults.releaseWebviewInTray;
    render(<SettingsPageView services={owner.services} />);
    await act(async () => fireEvent.click(setting("releaseWebviewInTray").getByRole("switch")));
    expect(owner.update).toHaveBeenLastCalledWith({
      releaseWebviewInTray: owner.data.defaults.releaseWebviewInTray,
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset category" }));
    expect(owner.confirm).toHaveBeenCalledOnce();
    expect(owner.update).toHaveBeenCalledTimes(1);
    const confirmation = owner.confirm.mock.calls[0]?.[0];
    if (!confirmation) throw new Error("Missing owner reset confirmation");
    await act(async () => confirmation.onConfirm());
    expect(owner.update.mock.calls.at(-1)?.[0]).toMatchObject({
      language: owner.data.defaults.language,
      releaseWebviewInTray: owner.data.defaults.releaseWebviewInTray,
    });
  });

  it("preserves CSS drafts in injected view state until an owner-applied profile clears them", () => {
    const owner = fixture("advanced");
    render(<SettingsPageView services={owner.services} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Owner CSS draft" }), {
      target: { value: ".draft { color: red; }" },
    });
    expect(owner.renderProfiles.mock.lastCall?.[0].hasDraft).toBe(true);
    expect(owner.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Search settings" }), {
      target: { value: "@id:userCss" },
    });
    expect(
      (screen.getByRole("textbox", { name: "Owner CSS draft" }) as HTMLTextAreaElement).value,
    ).toContain(".draft");
    act(() => owner.renderProfiles.mock.lastCall?.[0].onApplied());
    expect(owner.renderProfiles.mock.lastCall?.[0].hasDraft).toBe(false);
  });

  it("keeps every specialized production section and protected consent row explicit", () => {
    const owner = fixture("plugins");
    const view = render(<SettingsPageView services={owner.services} />);
    for (const kind of ["plugins", "uiProviders", "mountHostDetails"])
      expect(screen.getByTestId(`special-${kind}`)).toBeTruthy();
    for (const section of ["network", "shortcuts", "updates", "about", "advanced"] as const) {
      owner.data.section = section;
      view.rerender(<SettingsPageView services={owner.services} />);
      for (const kind of section === "advanced"
        ? ["storage", "logs"]
        : section === "network"
          ? ["network", "connectionClients"]
          : [section])
        expect(screen.getByTestId(`special-${kind}`)).toBeTruthy();
    }
    owner.data.section = "editor";
    view.rerender(<SettingsPageView services={owner.services} />);
    expect(
      screen.getByTestId("protected-row").querySelector('[data-setting="editorDraftRecovery"]'),
    ).toBeTruthy();
  });

  it("delegates navigation and preserves filters until an explicit owner navigation request", () => {
    const owner = fixture();
    const view = render(<SettingsPageView services={owner.services} />);
    const search = screen.getByRole("textbox", { name: "Search settings" }) as HTMLInputElement;
    fireEvent.change(search, { target: { value: "@section:editor" } });
    view.rerender(<SettingsPageView services={owner.services} />);
    expect(search.value).toBe("@section:editor");
    owner.data.settingsRequest += 1;
    view.rerender(<SettingsPageView services={owner.services} />);
    expect(search.value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Network & proxies" }));
    expect(owner.selectSection).toHaveBeenCalledWith("network");
  });

  it("exposes the resizable navigation and applies valid JSON settings through the owner", async () => {
    const owner = fixture();
    render(<SettingsPageView services={owner.services} />);
    const separator = screen.getByRole("separator", { name: "Resize settings navigation" });
    expect(separator.getAttribute("aria-valuenow")).toBe("192");
    fireEvent.keyDown(separator, { key: "ArrowRight" });
    expect(separator.getAttribute("aria-valuenow")).toBe("202");
    fireEvent.click(screen.getByRole("button", { name: "Open JSON settings" }));
    expect(owner.services.openJson).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(owner.update).not.toHaveBeenCalled();
  });
});

it("does not reserve an empty preference group for sections without subnavigation", () => {
  const owner = fixture("editor");
  render(<SettingsPageView services={owner.services} />);
  const navigation = screen.getByRole("navigation", { name: "Settings" });
  expect(within(navigation).getByRole("button", { name: "Text editor" })).toHaveProperty(
    "ariaCurrent",
    "page",
  );
  expect(navigation.querySelector(".settings__nav-group--preferences")).toBeNull();
});

it("recovers a failed search result without unmounting the search input", async () => {
  const owner = fixture();
  const renderFields = owner.services.renderPreferenceSurface;
  let fail = true;
  owner.services.renderPreferenceSurface = (props) => {
    if (fail && props.query) throw new Error("panel.viewState.duplicateKey");
    return renderFields(props);
  };
  render(<SettingsPageView services={owner.services} />, { onCaughtError: () => {} });
  const search = screen.getByRole<HTMLInputElement>("textbox", { name: "Search settings" });
  fireEvent.change(search, { target: { value: "@section:editor" } });
  expect(screen.getByRole("alert").textContent).toMatch(/Error reference [\w-]+/);
  expect(search.value).toBe("@section:editor");
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("textbox", { name: "Search settings" })).toBe(search);
  expect(search.value).toBe("@section:editor");
});

it("shows plugin security when a localized restriction term matches settings search", async () => {
  const owner = fixture();
  render(<SettingsPageView services={owner.services} />);
  const search = screen.getByRole<HTMLInputElement>("textbox", { name: "Search settings" });
  await i18n.changeLanguage("zh-CN");
  fireEvent.change(search, { target: { value: "受限" } });
  expect(screen.getByTestId("special-pluginSecurity")).toBeTruthy();
  expect(screen.queryByText("No matches")).toBeNull();
});

it("navigates installed plugins and groups, including disabled and unconfigured plugins", () => {
  const owner = fixture("plugins");
  owner.data.settings.settingsNavigationDepth = "full";
  owner.data.pluginSources = [
    { id: "community", name: "Community", url: "https://example.test", enabled: true },
  ];
  owner.data.plugins = [
    {
      id: "formatter",
      name: "Formatter",
      enabled: false,
      configuration: {
        version: 1,
        groups: [{ id: "style", title: "Code style" }],
        fields: [
          {
            id: "semi",
            group: "style",
            title: "Semicolons",
            default: true,
            schema: { type: "boolean" },
          },
        ],
      },
    },
    { id: "plain", name: "Plain plugin", configuration: undefined },
  ];
  const renderConfiguration = vi.fn(owner.services.renderConfiguration);
  owner.services.renderConfiguration = renderConfiguration;
  render(<SettingsPageView services={owner.services} />);
  const community = screen.getByRole("button", { name: "Community" });
  const pluginNavigation = document.querySelector<HTMLElement>(".settings__nav-children");
  if (!pluginNavigation) throw new Error("Missing plugin navigation");
  expect(community.closest(".settings__nav-group")?.className).toContain("settings__nav-group");
  expect(screen.getByText("Plugin security")).toBeTruthy();
  fireEvent.click(within(pluginNavigation).getByRole("button", { name: "Terminal" }));
  expect(
    owner.renderSpecial.mock.calls.filter(([kind]) => kind === "uiProviders").at(-1)?.[1],
  ).toMatchObject({ expanded: true, children: expect.anything() });
  fireEvent.click(screen.getByRole("button", { name: "Community" }));
  expect(screen.getByRole("button", { name: "Community" }).getAttribute("aria-current")).toBe(
    "location",
  );
  fireEvent.click(screen.getByRole("button", { name: "Formatter" }));
  expect(renderConfiguration.mock.lastCall?.[0].selection).toEqual({ pluginId: "formatter" });
  expect(screen.queryByTestId("special-plugins")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Code style" }));
  expect(renderConfiguration.mock.lastCall?.[0].selection).toEqual({
    pluginId: "formatter",
    groupId: "style",
  });
  fireEvent.click(screen.getByRole("button", { name: "Plain plugin" }));
  expect(renderConfiguration.mock.lastCall?.[0].selection).toEqual({ pluginId: "plain" });
  fireEvent.click(screen.getByRole("button", { name: /^Plugins$/ }));
  expect(renderConfiguration.mock.lastCall?.[0].selection).toBeNull();
  expect(screen.getByTestId("special-plugins")).toBeTruthy();
});

it("persists an installed application icon and lets the user reset an unavailable selection", async () => {
  const owner = fixture("appearance");
  const plugin = {
    id: "application-icons",
    name: "Tunnelde Application Icons",
    enabled: true,
    applicationIcons: [{ id: "classic", name: "Classic Tunnelde", renderer: "icons/classic.png" }],
  } as SettingsPageData["plugins"][number];
  owner.data.plugins = [plugin];
  const view = render(<SettingsPageView services={owner.services} />);
  const iconButton = () =>
    setting("applicationIcon").getByRole("button", { name: "Application icon" });
  fireEvent.click(iconButton());
  await act(async () => fireEvent.click(screen.getByRole("option", { name: /Classic Tunnelde/ })));
  expect(owner.update).toHaveBeenLastCalledWith({ applicationIcon: "application-icons:classic" });

  owner.data.settings.applicationIcon = "application-icons:classic";
  owner.data.plugins = [{ ...plugin, enabled: false }];
  view.rerender(<SettingsPageView services={owner.services} />);
  expect(iconButton().textContent).toContain("Missing icon (application-icons:classic)");
  fireEvent.click(iconButton());
  expect(screen.queryByRole("option", { name: /Classic Tunnelde/ })).toBeNull();
  await act(async () =>
    fireEvent.click(screen.getByRole("option", { name: "Built-in Tunnelde icon" })),
  );
  expect(owner.update).toHaveBeenLastCalledWith({ applicationIcon: "auto" });
});

it("defaults to two levels and keeps deep content available with one navigation level", () => {
  const owner = fixture("appearance");
  const view = render(<SettingsPageView services={owner.services} />);
  const nav = screen.getByRole("navigation", { name: "Settings" });
  expect(owner.data.settings.settingsNavigationDepth).toBe("2");
  fireEvent.click(within(nav).getByRole("button", { name: "Typography" }));
  expect(within(nav).getByRole("button", { name: "Typography" }).ariaCurrent).toBe("location");
  owner.data.settings = { ...owner.data.settings, settingsNavigationDepth: "1" };
  view.rerender(<SettingsPageView services={owner.services} />);
  expect(within(nav).queryByRole("button", { name: "Typography" })).toBeNull();
  expect(nav.querySelectorAll("button")).toHaveLength(15);
  expect(within(nav).getByRole("button", { name: "Appearance" }).ariaCurrent).toBe("page");
  expect(document.querySelector('[data-setting="uiFontSize"]')).toBeTruthy();
  owner.data.settings = { ...owner.data.settings, settingsNavigationDepth: "2" };
  view.rerender(<SettingsPageView services={owner.services} />);
  expect(within(nav).getByRole("button", { name: "Typography" }).ariaCurrent).toBe("location");
});

it("places plugins and management at level two and restores the closest visible active ancestor", () => {
  const owner = fixture("plugins");
  owner.data.plugins = [
    {
      id: "formatter",
      name: "Formatter",
      enabled: false,
      configuration: { version: 1, groups: [{ id: "style", title: "Code style" }], fields: [] },
    },
  ] as SettingsPageData["plugins"];
  const configuration = vi.fn(owner.services.renderConfiguration);
  owner.services.renderConfiguration = configuration;
  const view = render(<SettingsPageView services={owner.services} />);
  const nav = screen.getByRole("navigation", { name: "Settings" });
  const plugin = () => within(nav).getByRole("button", { name: "Formatter" });
  expect(plugin().dataset.navigationLevel).toBe("2");
  expect(within(nav).getByRole("button", { name: "Plugin security" }).dataset.navigationLevel).toBe(
    "2",
  );
  expect(within(nav).queryByRole("button", { name: "Code style" })).toBeNull();
  for (const depth of ["3", "full"] as const) {
    owner.data.settings = { ...owner.data.settings, settingsNavigationDepth: depth };
    view.rerender(<SettingsPageView services={owner.services} />);
    expect(within(nav).getByRole("button", { name: "Code style" }).dataset.navigationLevel).toBe(
      "3",
    );
  }
  fireEvent.click(within(nav).getByRole("button", { name: "Code style" }));
  for (const [depth, label] of [
    ["2", "Formatter"],
    ["1", "Plugins"],
  ] as const) {
    owner.data.settings = { ...owner.data.settings, settingsNavigationDepth: depth };
    view.rerender(<SettingsPageView services={owner.services} />);
    expect(within(nav).getByRole("button", { name: label }).hasAttribute("aria-current")).toBe(
      true,
    );
    expect(nav.querySelectorAll("[aria-current]")).toHaveLength(1);
    expect(within(nav).queryByRole("button", { name: "Code style" })).toBeNull();
    expect(configuration.mock.lastCall?.[0].selection).toEqual({
      pluginId: "formatter",
      groupId: "style",
    });
  }
  owner.data.settings = { ...owner.data.settings, settingsNavigationDepth: "full" };
  view.rerender(<SettingsPageView services={owner.services} />);
  expect(within(nav).getByRole("button", { name: "Code style" }).ariaCurrent).toBe("location");
  const pluginNav = nav.querySelector<HTMLElement>(".settings__nav-children")!;
  fireEvent.click(within(pluginNav).getByRole("button", { name: "Terminal" }));
  for (const [depth, label] of [
    ["3", i18n.t("providers.hostMounts")],
    ["2", i18n.t("providers.title")],
    ["1", "Plugins"],
  ] as const) {
    owner.data.settings = { ...owner.data.settings, settingsNavigationDepth: depth };
    view.rerender(<SettingsPageView services={owner.services} />);
    expect(within(nav).getByRole("button", { name: label }).hasAttribute("aria-current")).toBe(
      true,
    );
    expect(nav.querySelectorAll("[aria-current]")).toHaveLength(1);
  }
});

it("edits all four navigation depth choices through the General preference owner", async () => {
  const owner = fixture();
  const view = render(<SettingsPageView services={owner.services} />);
  const select = setting("settingsNavigationDepth").getByRole("button", {
    name: "Settings navigation depth",
  });
  expect(select.textContent).toBe("2");
  fireEvent.click(select);
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "1",
    "2",
    "3",
    "Full",
  ]);
  await act(async () => fireEvent.click(screen.getByRole("option", { name: "Full" })));
  expect(owner.update).toHaveBeenLastCalledWith({ settingsNavigationDepth: "full" });
  owner.data.settings = { ...owner.data.settings, settingsNavigationDepth: "full" };
  view.rerender(<SettingsPageView services={owner.services} />);
  await act(async () =>
    fireEvent.click(
      setting("settingsNavigationDepth").getByRole("button", {
        name: "Reset Settings navigation depth",
      }),
    ),
  );
  expect(owner.update).toHaveBeenLastCalledWith({ settingsNavigationDepth: "2" });
});
