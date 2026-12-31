import type { ComponentProps, Dispatch, ReactNode, SetStateAction } from "react";
import type { Settings, SettingsPatch, PluginInfo, MarketSource } from "@/lib/api/types";
import type { SettingsSection } from "@/store/workspace/navigation";
import type { ConfigurationMatches } from "@/features/plugins/configuration/data/search";
import type { ConfirmOptions } from "@/store/ui/dialogs";
import type { PreferenceFieldsServices } from "../components/PreferenceFieldsView";
import type { PreferenceRowProps } from "../components/PreferenceRow";
import type { PreferenceSurface } from "../components/PreferenceSurface";
export interface SettingsPageData {
  settings: Settings;
  defaults: Settings;
  platform: string;
  plugins: Pick<PluginInfo, "id" | "name" | "configuration" | "localization" | "enabled">[];
  pluginSources: MarketSource[];
  error: string | null;
  saving: boolean;
  updatesBusy: boolean;
  section: SettingsSection;
  settingsRequest: number;
  shortcutRequest: number;
}
export type SettingsSpecialSection =
  | "plugins"
  | "about"
  | "updates"
  | "uiProviders"
  | "mountHostDetails"
  | "connectionClients"
  | "network"
  | "shortcuts"
  | "storage"
  | "logs"
  | "habits"
  | "security"
  | "pluginSecurity"
  | "knownHosts";
/** Document-local view services, not a serializable IPC or whole-store proxy.
 * A native owner must implement every section/effect before admitting a page. */
export interface SettingsPageServices {
  useData(): SettingsPageData;
  useViewState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>];
  update(patch: SettingsPatch): Promise<boolean>;
  openJson(): Promise<void>;
  reset(): Promise<void>;
  confirm(options: ConfirmOptions): void;
  selectSection(section: SettingsSection): void;
  renderProfiles(props: { hasDraft: boolean; onApplied(): void }): ReactNode;
  renderSpecial(
    section: SettingsSpecialSection,
    options?: { expanded?: boolean; children?: ReactNode },
  ): ReactNode;
  renderConfiguration(props: {
    query: string;
    matches?: ConfigurationMatches;
    hidden: boolean;
    visible: boolean;
    selection?: { pluginId: string; groupId?: string } | null;
  }): ReactNode;
  renderPreferenceSurface(props: ComponentProps<typeof PreferenceSurface>): ReactNode;
  renderProtectedRow(props: PreferenceRowProps): ReactNode;
  fields: PreferenceFieldsServices;
}
