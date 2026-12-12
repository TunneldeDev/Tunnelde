import type { TFunction } from "i18next";
import { localizeConfiguration } from "@/features/plugins/configuration/data/localization";
import { UI_PROVIDER_SETTINGS_TARGETS } from "@/features/plugins/components/UiProviderSettingsView";
import type { SettingsPageData } from "../runtime/settingsPageServices";
import type { SettingsNavigationNode } from "./navigationTree";

type Selection = { pluginId: string; groupId?: string };

export function pluginNavigation({
  plugins,
  sources,
  t,
  locale,
  onAnchor,
  onPlugin,
}: {
  plugins: SettingsPageData["plugins"];
  sources: SettingsPageData["pluginSources"];
  t: TFunction;
  locale: string;
  onAnchor(anchor: string): void;
  onPlugin(selection: Selection, anchor: string): void;
}): SettingsNavigationNode[] {
  const entry = (id: string, label: string, children?: SettingsNavigationNode[]) => ({
    id,
    label,
    onSelect: () => onAnchor(id),
    children,
  });
  return [
    entry("settings-plugin-security", t("pluginSecurity.title"), [
      entry("settings-plugin-security-restricted", t("pluginSecurity.restricted")),
      entry("settings-plugin-security-approved", t("pluginSecurity.grants")),
    ]),
    entry("settings-plugin-recovery", t("runnerRecovery.title")),
    entry(
      "settings-plugin-sources",
      t("market.sources"),
      sources.map((source) => entry("settings-plugin-source-" + source.id, source.name)),
    ),
    entry("settings-plugin-node", t("plugins.node.title"), [
      entry("settings-plugin-node-status", t("settings.nodeStatus")),
      entry("settings-plugin-node-actions", t("settings.nodeActions")),
    ]),
    entry("settings-plugin-providers", t("providers.title"), [
      entry(
        "settings-plugin-mounts",
        t("providers.hostMounts"),
        UI_PROVIDER_SETTINGS_TARGETS.map((target) =>
          entry(`settings-plugin-provider-${target}`, t(`providers.${target}`)),
        ),
      ),
    ]),
    ...plugins.map((plugin): SettingsNavigationNode => {
      const id = "settings-plugin-configuration-" + plugin.id;
      return {
        id,
        label: plugin.name,
        onSelect: () => onPlugin({ pluginId: plugin.id }, id),
        children: localizeConfiguration(plugin, locale)?.groups.map((group) => ({
          id: id + "-" + group.id,
          label: group.title,
          onSelect: () => onPlugin({ pluginId: plugin.id, groupId: group.id }, id + "-" + group.id),
        })),
      };
    }),
  ];
}
