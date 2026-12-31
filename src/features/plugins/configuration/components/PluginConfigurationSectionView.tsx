import { CONFIGURATION_SEARCH_FIELDS } from "@/lib/search/definitions";
import type { ConfigurationPlugin, ConfigurationServices } from "../data/services";
import { useTranslation } from "react-i18next";
import { SearchField } from "@/components/ui/form/SearchField";
import { ConfigurationFormView } from "./ConfigurationFormView";
import { matchPluginConfigurations, type ConfigurationMatches } from "../data/search";
import { parseSearchQuery } from "@/lib/search/query";
import "./configuration.css";

function PluginGroup({
  plugin,
  query,
  matches,
  visible,
  services,
  selection,
}: {
  plugin: ConfigurationPlugin;
  services: ConfigurationServices;
  query: string;
  matches: number;
  visible: boolean;
  selection?: { pluginId: string; groupId?: string } | null;
}) {
  const { useViewState } = services;
  const key = `configuration:${plugin.id}:${plugin.fingerprint ?? ""}`;
  const [opened, setOpened] = useViewState(`${key}:opened`, false);
  const [expanded, setExpanded] = useViewState(`${key}:expanded`, false);
  const { t } = useTranslation();
  const selected = selection?.pluginId === plugin.id;
  const shown = (!selection || selected) && (!query || matches > 0);
  const open = expanded || selected || (!!query && matches > 0);
  return (
    <details
      id={`settings-plugin-configuration-${plugin.id}`}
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
  matches: outerMatches,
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
  matches?: ConfigurationMatches;
  visible?: boolean;
  hidden?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { useViewState } = services;
  const [localQuery, setLocalQuery] = useViewState("configuration:query", "");
  const query = outerQuery || (selection ? "" : localQuery);
  if (!plugins.length) return null;
  const matches =
    outerMatches ??
    (query && !hidden
      ? matchPluginConfigurations(
          plugins,
          parseSearchQuery(query, CONFIGURATION_SEARCH_FIELDS),
          i18n.language,
        )
      : undefined);
  const ordered = matches?.direct.size
    ? [...plugins].sort(
        (a, b) => Number(matches.direct.has(b.id)) - Number(matches.direct.has(a.id)),
      )
    : plugins;
  return (
    <section
      id="settings-plugin-configuration"
      className="settings-subsection plugin-configuration"
      hidden={hidden}
      aria-label={t("configuration.title")}
    >
      <h3 className="settings-subtitle">{t("configuration.title")}</h3>
      <div className="settings-preference-group__body plugin-configuration__body">
        <p className="settings-hint">{t("configuration.hint")}</p>
        {!outerQuery && !selection ? (
          <SearchField
            value={localQuery}
            onChange={setLocalQuery}
            aria-label={t("configuration.search")}
            placeholder={t("configuration.searchPlaceholder")}
            fields={CONFIGURATION_SEARCH_FIELDS}
          />
        ) : null}
        {ordered.map((plugin) => (
          <PluginGroup
            key={`${plugin.id}:${plugin.fingerprint}`}
            plugin={plugin}
            query={query}
            matches={
              query
                ? (matches?.counts.get(plugin.id) ?? 0)
                : (plugin.configuration?.fields.length ?? 0)
            }
            visible={visible}
            services={services}
            selection={selection}
          />
        ))}
        {query && !matches?.total ? <p>{t("common.noResults")}</p> : null}
      </div>
    </section>
  );
}
