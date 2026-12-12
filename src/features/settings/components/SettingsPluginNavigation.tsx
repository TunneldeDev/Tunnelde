import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/text/format";
import { UI_PROVIDER_SETTINGS_TARGETS } from "@/features/plugins/components/UiProviderSettingsView";
import type { SettingsPageData } from "../runtime/settingsPageServices";

type Selection = { pluginId: string; groupId?: string };

export function SettingsPluginNavigation({
  plugins,
  sources,
  selection,
  anchor,
  onAnchor,
  onPlugin,
}: {
  plugins: SettingsPageData["plugins"];
  sources: SettingsPageData["pluginSources"];
  selection: Selection | null;
  anchor: string | null;
  onAnchor(anchor: string): void;
  onPlugin(selection: Selection, anchor: string): void;
}) {
  const { t } = useTranslation();
  const entry = (id: string, label: string) => (
    <button
      key={id}
      type="button"
      className={cn("settings__nav-item settings__nav-item--child", anchor === id && "is-active")}
      aria-current={anchor === id ? "location" : undefined}
      onClick={() => onAnchor(id)}
    >
      {label}
    </button>
  );
  const group = (id: string, label: string, children: ReactNode) => (
    <div className="settings__nav-branch">
      {entry(id, label)}
      <div className="settings__nav-group">{children}</div>
    </div>
  );
  return (
    <div className="settings__nav-children" aria-label={t("settings.plugins")}>
      {group(
        "settings-plugin-security",
        t("pluginSecurity.title"),
        <>
          {entry("settings-plugin-security-restricted", t("pluginSecurity.restricted"))}
          {entry("settings-plugin-security-approved", t("pluginSecurity.grants"))}
        </>,
      )}
      {entry("settings-plugin-recovery", t("runnerRecovery.title"))}
      {group(
        "settings-plugin-sources",
        t("market.sources"),
        <>
          {entry("settings-plugin-sources", t("market.sources"))}
          <div className="settings__nav-group">
            {sources.map((source) => entry("settings-plugin-source-" + source.id, source.name))}
          </div>
        </>,
      )}
      {group(
        "settings-plugin-node",
        t("plugins.node.title"),
        <>
          {entry("settings-plugin-node-status", t("settings.nodeStatus"))}
          {entry("settings-plugin-node-actions", t("settings.nodeActions"))}
        </>,
      )}
      {group(
        "settings-plugin-providers",
        t("providers.title"),
        <div className="settings__nav-branch">
          {entry("settings-plugin-mounts", t("providers.hostMounts"))}
          <div className="settings__nav-group">
            {UI_PROVIDER_SETTINGS_TARGETS.map((target) =>
              entry(`settings-plugin-provider-${target}`, t(`providers.${target}`)),
            )}
          </div>
        </div>,
      )}
      {group(
        "settings-plugin-configuration",
        t("configuration.title"),
        plugins.map((plugin) => (
          <div className="settings__nav-branch" key={plugin.id}>
            <button
              type="button"
              className={cn(
                "settings__nav-item settings__nav-item--child settings__nav-item--plugin",
                selection?.pluginId === plugin.id && "is-active",
              )}
              aria-current={selection?.pluginId === plugin.id ? "page" : undefined}
              onClick={() =>
                onPlugin({ pluginId: plugin.id }, "settings-plugin-configuration-" + plugin.id)
              }
            >
              {plugin.name}
            </button>
            {selection?.pluginId === plugin.id && plugin.configuration?.groups.length ? (
              <div className="settings__nav-group">
                {plugin.configuration.groups.map((group) => (
                  <button
                    type="button"
                    key={group.id}
                    className={cn(
                      "settings__nav-item settings__nav-item--group",
                      selection.groupId === group.id && "is-active",
                    )}
                    onClick={() =>
                      onPlugin(
                        { pluginId: plugin.id, groupId: group.id },
                        "settings-plugin-configuration-" + plugin.id + "-" + group.id,
                      )
                    }
                  >
                    {group.title}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )),
      )}
    </div>
  );
}
