import { openSettingsJsonEditor } from "../data/openSettingsJson";
import { KnownHostsSettings } from "../knownHosts/KnownHostsSettings";
import { SecuritySettings } from "@/features/security/SecuritySettings";
import { HabitsSettings } from "../HabitsSettings";
import { useShortcutConflicts } from "@/store/preferences/shortcutConflicts";
import { AboutPage } from "@/features/about/AboutPage";
import { MountHostDetailsSettings } from "@/features/plugins/mounts/components/MountHostDetailsSettings";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import { useSettings } from "@/store/preferences/settings";
import { UpdateStatus } from "../updates/UpdateSettings";
import { useUpdates } from "@/store/updates";
import { useDialogs } from "@/store/ui/dialogs";
import { useNavigation } from "@/store/workspace/navigation";
import { PluginSecuritySection } from "@/features/plugins/components/PluginSecuritySection";
import { PluginSettingsSection } from "@/features/plugins/components/PluginSettingsSection";
import { PluginConfigurationSection } from "@/features/plugins/configuration/components/PluginConfigurationSection";
import { usePlugins } from "@/store/plugins";
import { UiProviderSettings } from "@/features/plugins/components/UiProviderSettings";
import { KeyboardShortcuts } from "../keyboard/KeyboardShortcuts";
import { SettingsProfiles } from "../profiles/SettingsProfiles";
import { NetworkSettingsSection } from "../network/NetworkSettings";
import { LogViewer } from "../LogViewer";
import { StorageSettings } from "../storage/StorageSettings";
import { ConnectionClientsView } from "../components/ConnectionClientsView";
import { connectionClientSettings } from "@/lib/api/connections/clients";
import { useBackgroundGuard, useViewState } from "@/lib/session/workspace/viewState";
import { useMarketplace } from "@/store/plugins/marketplace";
import { PreferenceSurface } from "../components/PreferenceSurface";
import { mainPreferenceFieldsServices } from "../components/PreferenceFields";
import { PreferenceRow } from "../components/PreferenceRow";
import type { SettingsPageServices } from "./settingsPageServices";

export const mainSettingsPageServices: SettingsPageServices = {
  useData() {
    const settings = useSettings((s) => s.settings),
      info = useSettings((s) => s.info);
    const error = useSettings((s) => s.error),
      saving = useSettings((s) => s.saving);
    const plugins = usePlugins((s) => s.items);
    const pluginSources = useMarketplace((s) => s.config.sources);
    const updatesBusy = useUpdates(
      (s) => s.busy || s.state?.phase === "downloading" || s.state?.phase === "ready",
    );
    const section = useNavigation((s) => s.settingsSection),
      settingsRequest = useNavigation((s) => s.settingsRequest);
    const shortcutRequest = useShortcutConflicts((s) => s.request);
    return {
      settings,
      defaults: info?.defaultSettings ?? createDefaultSettings(info?.os),
      platform: info?.os ?? "",
      plugins,
      pluginSources,
      error,
      saving,
      updatesBusy,
      section,
      settingsRequest,
      shortcutRequest,
    };
  },
  useViewState,
  update: (patch) => useSettings.getState().update(patch),
  openJson: openSettingsJsonEditor,
  reset: () => useSettings.getState().reset(),
  confirm: (options) => useDialogs.getState().confirm(options),
  selectSection: (section) => useNavigation.getState().selectSettings(section),
  renderProfiles: (props) => <SettingsProfiles {...props} />,
  renderSpecial(section, options) {
    switch (section) {
      case "knownHosts":
        return <KnownHostsSettings expanded={options?.expanded} />;
      case "security":
        return <SecuritySettings />;
      case "pluginSecurity":
        return <PluginSecuritySection />;
      case "habits":
        return <HabitsSettings />;
      case "plugins":
        return <PluginSettingsSection />;
      case "about":
        return <AboutPage embedded />;
      case "updates":
        return <UpdateStatus />;
      case "uiProviders":
        return (
          <UiProviderSettings expanded={options?.expanded}>{options?.children}</UiProviderSettings>
        );
      case "mountHostDetails":
        return <MountHostDetailsSettings />;
      case "connectionClients":
        return (
          <ConnectionClientsView run={connectionClientSettings} useBusyGuard={useBackgroundGuard} />
        );
      case "network":
        return <NetworkSettingsSection />;
      case "shortcuts":
        return <KeyboardShortcuts />;
      case "storage":
        return <StorageSettings />;
      case "logs":
        return <LogViewer />;
    }
  },
  renderConfiguration: (props) => <PluginConfigurationSection {...props} />,
  renderPreferenceSurface: (props) => <PreferenceSurface {...props} />,
  renderProtectedRow: (props) => <PreferenceRow {...props} />,
  fields: mainPreferenceFieldsServices,
};
