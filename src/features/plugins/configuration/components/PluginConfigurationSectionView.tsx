import type { ConfigurationPlugin, ConfigurationServices } from "../data/services";
import { useTranslation } from "react-i18next";
import { SearchField } from "@/components/ui/form/SearchField";
import { ConfigurationFormView } from "./ConfigurationFormView";
import { configurationFilterKeys, matchingConfigurationFields } from "../data/search";
import "./configuration.css";

function PluginGroup({
  plugin,
  query,
  visible,
  services,
  selection,
}: {
  plugin: ConfigurationPlugin;
  services: ConfigurationServices;
  query: string;
  visible: boolean;
  selection?: { pluginId: string; groupId?: string } | null;
}) {
  const { useViewState } = services;
  const key = `configuration:${plugin.id}:${plugin.fingerprint ?? ""}`;
  const [opened, setOpened] = useViewState(`${key}:opened`, false);
  const [expanded, setExpanded] = useViewState(`${key}:expanded`, false);
  const { t } = useTranslation();
  const matches = matchingConfigurationFields(plugin, query).length;
  const selected = selection?.pluginId === plugin.id;
  const shown = (!selection || selected) && (!query || matches > 0);
  const open = expanded || selected || (!!query && matches > 0);
  return (
    <details
      className="plugin-configuration__plugin"
      hidden={!shown}
      open={open}
      onToggle={(event) => {
        setExpanded(event.currentTarget.open);
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>
        <span>
          <strong>{plugin.name}</strong>
          <code>{plugin.id}</code>
        </span>
        <small>
          {plugin.configuration ? `${matches} / ${plugin.configuration.fields.length}` : null}
        </small>
      </summary>
      {!plugin.configuration ? (
        <p className="plugin-configuration__empty">{t("configuration.noSettings")}</p>
      ) : opened || open ? (
        <ConfigurationFormView
          services={services}
          plugin={plugin}
          query={query}
          visible={visible && shown && open}
          groupId={
            selected && plugin.configuration.groups.some((group) => group.id === selection.groupId)
              ? selection.groupId
              : undefined
          }
        />
      ) : null}
    </details>
  );
}
export function PluginConfigurationSectionView({
  query: outerQuery = "",
  visible = true,
  hidden = false,
  plugins,
  services,
  selection,
}: {
  selection?: { pluginId: string; groupId?: string } | null;
  plugins: ConfigurationPlugin[];
  services: ConfigurationServices;
  query?: string;
  visible?: boolean;
  hidden?: boolean;
}) {
  const { t } = useTranslation();
  const { useViewState } = services;
  const [localQuery, setLocalQuery] = useViewState("configuration:query", "");
  const query = outerQuery || (selection ? "" : localQuery);
  if (!plugins.length) return null;
  return (
    <section
      className="settings-subsection plugin-configuration"
      hidden={hidden}
      aria-label={t("configuration.title")}
    >
      <h3 className="settings-subtitle">{t("configuration.title")}</h3>
      <p className="settings-hint">{t("configuration.hint")}</p>
      {!outerQuery && !selection ? (
        <SearchField
          value={localQuery}
          onChange={setLocalQuery}
          aria-label={t("configuration.search")}
          placeholder={t("configuration.searchPlaceholder")}
          filterKeys={configurationFilterKeys}
          presets={[
            ...plugins.map((plugin) => ({ key: "plugin", value: plugin.id, label: plugin.name })),
            { key: "group", value: "", label: t("configuration.groupFilter") },
            { key: "id", value: "", label: t("configuration.fieldFilter") },
          ]}
        />
      ) : null}
      {plugins.map((plugin) => (
        <PluginGroup
          key={`${plugin.id}:${plugin.fingerprint}`}
          plugin={plugin}
          query={query}
          visible={visible}
          services={services}
          selection={selection}
        />
      ))}
      {query && !plugins.some((plugin) => matchingConfigurationFields(plugin, query).length) ? (
        <p>{t("common.noResults")}</p>
      ) : null}
    </section>
  );
}
