import { localizeConfiguration } from "./localization";
import { CONFIGURATION_SEARCH_FIELDS } from "@/lib/search/definitions";
import { matchesSearch, parseSearchQuery } from "@/lib/search/query";
import type { PluginInfo } from "@/lib/api/types";
import type { ConfigurationField } from "@/lib/extensions/contracts/configuration/schema";

export const configurationFilterKeys = CONFIGURATION_SEARCH_FIELDS;
export function matchingConfigurationFields(
  plugin: Pick<PluginInfo, "id" | "name" | "configuration" | "localization">,
  query: string,
  locale = "",
): ConfigurationField[] {
  const search = parseSearchQuery(query, configurationFilterKeys);
  const localized = localizeConfiguration(plugin, locale);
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
          plugin: [plugin.id, plugin.name],
          group: [field.group, group?.title, groupTitle],
          id: field.id,
          section: "plugins",
          is: [],
        },
      );
    }) ?? []
  );
}
