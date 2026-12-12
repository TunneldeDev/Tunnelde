import { useState } from "react";
import { vi } from "vitest";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import type {
  SettingsPageData,
  SettingsPageServices,
} from "@/features/settings/settingsPageServices";
import {
  PluginSettingsSectionView,
  type PluginSourceServices,
} from "@/features/plugins/components/PluginSettingsSectionView";
import {
  PluginSecuritySectionView,
  type PluginSecurityServices,
} from "@/features/plugins/components/PluginSecuritySectionView";
import {
  NodeRuntimeSectionView,
  type NodeRuntimeServices,
} from "@/features/plugins/components/NodeRuntimeSectionView";
import {
  UiProviderSettingsView,
  UI_PROVIDER_SETTINGS_TARGETS,
} from "@/features/plugins/components/UiProviderSettingsView";
import { PluginConfigurationSectionView } from "@/features/plugins/configuration/components/PluginConfigurationSectionView";
import type { ConfigurationServices } from "@/features/plugins/configuration/data/services";
import type { ConfigurationSnapshot } from "@/lib/extensions/contracts/configuration/document";

export const schema: ConfigurationSnapshot["schema"] = {
  version: 1,
  groups: [
    { id: "general", title: "General options" },
    { id: "extra", title: "Extra options" },
  ],
  fields: [
    {
      id: "name",
      group: "general",
      title: "Display name",
      default: "original",
      schema: { type: "string", maxLength: 32 },
    },
    { id: "flag", group: "extra", title: "Flag", default: false, schema: { type: "boolean" } },
  ],
};
export const snapshot: ConfigurationSnapshot = {
  schema,
  schemaDigest: "digest",
  revision: "initial",
  storedVersion: null,
  storedDigest: null,
  status: "ready",
  values: { name: "original", flag: false },
};
export function fixture() {
  const defaults = createDefaultSettings("windows");
  const data: SettingsPageData = {
    settings: { ...defaults, settingsNavigationDepth: "full" },
    defaults,
    platform: "windows",
    error: null,
    saving: false,
    updatesBusy: false,
    section: "plugins",
    settingsRequest: 0,
    shortcutRequest: 0,
    plugins: [{ id: "example", name: "Example", enabled: false, configuration: schema }],
    pluginSources: [
      { id: "community", name: "Community", url: "https://example.test/index.json", enabled: true },
    ],
  };
  const captured = new Map<string, unknown>();
  const useViewState: SettingsPageServices["useViewState"] = <T,>(key: string, initial: T) => {
    const [value, setValue] = useState<T>(() =>
      captured.has(key) ? (captured.get(key) as T) : initial,
    );
    captured.set(key, value);
    return [value, setValue];
  };
  const idle = vi.fn(async () => {});
  const security: PluginSecurityServices = {
    useData: () => ({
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
      plugins: data.plugins,
    }),
    useViewState,
    useBusyGuard: vi.fn(),
    load: idle,
    setRestricted: vi.fn(async () => true),
    revoke: vi.fn(async () => true),
    dismissRecovery: vi.fn(),
    copyError: vi.fn(),
  };
  const runtime: NodeRuntimeServices = {
    useData: () => ({
      info: null,
      busy: null,
      error: null,
      progress: null,
      cancelling: false,
      nativeAvailable: true,
    }),
    useBusyGuard: vi.fn(),
    load: idle,
    check: idle,
    choose: idle,
    allowSystem: idle,
    install: idle,
    cancel: idle,
    confirm: vi.fn(),
  };
  const sources: PluginSourceServices = {
    useData: () => ({
      sources: data.pluginSources,
      ready: true,
      configLoading: false,
      configError: null,
    }),
    readSources: () => data.pluginSources,
    load: idle,
    change: idle,
    test: vi.fn(async () => 0),
    confirm: vi.fn(),
    notify: vi.fn(),
    copyError: vi.fn(),
    useViewState,
    useBusyGuard: vi.fn(),
    renderSecurity: () => <PluginSecuritySectionView services={security} />,
    renderRecovery: () => <section id="settings-plugin-recovery" />,
    renderRuntime: () => <NodeRuntimeSectionView services={runtime} />,
  };
  const configuration: ConfigurationServices = {
    client: {
      get: vi.fn(async () => snapshot),
      update: vi.fn(async () => snapshot),
      migrate: vi.fn(async () => snapshot),
      restore: vi.fn(async () => snapshot),
      backups: vi.fn(async () => []),
      deleteBackup: idle,
    },
    observe: idle,
    useViewState,
    useBusyGuard: vi.fn(),
    confirm: vi.fn(),
  };
  const services: SettingsPageServices = {
    useData: () => data,
    useViewState,
    update: vi.fn(async () => true),
    updateJson: vi.fn(async () => true),
    reset: idle,
    confirm: vi.fn(),
    selectSection: vi.fn((section) => {
      data.section = section;
      data.settingsRequest++;
    }),
    renderProfiles: () => null,
    renderPreferenceSurface: ({ children }) => children,
    renderProtectedRow: () => null,
    fields: {
      renderTerminalPreview: () => null,
      renderUpdateSource: () => null,
      renderHostList: () => null,
      renderCss: () => null,
      renderRow: () => null,
    },
    renderSpecial: (section, options) => {
      if (section === "plugins") return <PluginSettingsSectionView services={sources} />;
      if (section === "uiProviders")
        return (
          <UiProviderSettingsView
            rows={UI_PROVIDER_SETTINGS_TARGETS.map((target) => ({
              target,
              selected: null,
              candidates: [],
            }))}
            expanded={options?.expanded}
            busy={false}
            choose={idle}
            useViewState={useViewState}
            useBusyGuard={vi.fn()}
          >
            {options?.children}
          </UiProviderSettingsView>
        );
      if (section === "mountHostDetails") return <div id="settings-plugin-mounts" />;
      return null;
    },
    renderConfiguration: (props) => (
      <PluginConfigurationSectionView {...props} plugins={data.plugins} services={configuration} />
    ),
  };
  return { data, services, captured, configuration };
}
