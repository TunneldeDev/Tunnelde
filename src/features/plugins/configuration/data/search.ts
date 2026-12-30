import { localizeConfiguration } from "./localization";
import { CONFIGURATION_SEARCH_FIELDS } from "@/lib/search/definitions";
import { matchesSearch, parseSearchQuery, searchText, type SearchQuery } from "@/lib/search/query";
import type { PluginInfo } from "@/lib/api/types";
import type { ConfigurationField } from "@/lib/extensions/contracts/configuration/schema";

export const configurationFilterKeys = CONFIGURATION_SEARCH_FIELDS;

type SearchablePlugin = Pick<PluginInfo, "id" | "name" | "configuration" | "localization">;

function pluginSearchFields(plugin: SearchablePlugin) {
  const identity = [plugin.id, plugin.name].map(searchText);
  return {
    plugin: (value: string) => identity.some((term) => term.includes(value)),
    section: "plugins",
  };
}

/** A plugin with no declared fields still has a searchable entry in Settings. */
export function matchPluginConfigurations(
  plugins: SearchablePlugin[],
  search: SearchQuery,
  locale: string,
) {
  let total = 0;
  const counts = new Map<string, number>();
  const direct = new Set<string>();
  for (const plugin of plugins) {
    const identity = matchesSearch(
      search,
      plugin.id + " " + plugin.name,
      pluginSearchFields(plugin),
    );
    const count = plugin.configuration
      ? matchingConfigurationFields(plugin, search, locale).length
      : Number(identity);
    if (!count) continue;
    if (identity && search.text.length) direct.add(plugin.id);
    counts.set(plugin.id, count);
    total += count;
  }
  return { total, counts, direct };
}

export type ConfigurationMatches = ReturnType<typeof matchPluginConfigurations>;

export function matchingConfigurationFields(
  plugin: SearchablePlugin,
  query: string | SearchQuery,
  locale = "",
): ConfigurationField[] {
  const search =
    typeof query === "string" ? parseSearchQuery(query, configurationFilterKeys) : query;
  const localized = localizeConfiguration(plugin, locale);
  const pluginFields = pluginSearchFields(plugin);
  return (
    plugin.configuration?.fields.filter((field) => {
      const group = plugin.configuration?.groups.find((group) => group.id === field.group);
      const translated = localized?.fields.find((entry) => entry.id === field.id);
      const groupTitle = localized?.groups.find((entry) => entry.id === field.group)?.title;
      return matchesSearch(
        search,
        [
          plugin.id,
          plugin.name,
          field.id,
          field.title,
          field.description,
          group?.title,
          translated?.title,
          translated?.description,
          groupTitle,
          ...(field.schema.type === "string" ? (field.schema.enum ?? []) : []),
          ...Object.values(translated?.enumLabels ?? {}),
        ].join(" "),
        {
          ...pluginFields,
          group: [field.group, group?.title, groupTitle],
          id: field.id,
        },
      );
    }) ?? []
  );
}
