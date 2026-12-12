import { isPluginLocalizationLocale } from "@/lib/extensions/contracts/localizationLocale";
import type { PluginInfo } from "@/lib/api/types";
import type {
  ConfigurationField,
  ConfigurationSchema,
} from "@/lib/extensions/contracts/configuration/schema";
import type { PluginLocalization } from "@/lib/extensions/contracts/localization";

export type LocalizedConfigurationField = ConfigurationField & {
  enumLabels?: Record<string, string>;
};
type Translations = PluginLocalization["locales"][string]["configuration"];

function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Presentation only. The source schema and values keep their original identity and metadata. */
export function localizeConfiguration(
  plugin: Pick<PluginInfo, "configuration" | "localization">,
  locale: string,
  schema: ConfigurationSchema | null | undefined = plugin.configuration,
): (Omit<ConfigurationSchema, "fields"> & { fields: LocalizedConfigurationField[] }) | null {
  if (!schema) return null;
  const locales =
    plugin.localization?.version === 1 && isPluginLocalizationLocale(locale)
      ? plugin.localization.locales
      : undefined;
  const normalized = locale.toLowerCase();
  const lookup = (language: string): Translations | undefined =>
    Object.entries(locales ?? {}).find(([key]) => key.toLowerCase() === language)?.[1]
      .configuration;
  const exact = lookup(normalized);
  const base = lookup(normalized.split("-")[0]!);
  return {
    ...schema,
    groups: schema.groups.map((group) => ({
      ...group,
      title:
        own(exact?.groups, group.id)?.title ?? own(base?.groups, group.id)?.title ?? group.title,
    })),
    fields: schema.fields.map((field) => {
      const translated = own(exact?.fields, field.id);
      const fallback = own(base?.fields, field.id);
      const choices = field.schema.type === "string" ? field.schema.enum : undefined;
      return {
        ...field,
        title: translated?.title ?? fallback?.title ?? field.title,
        description: translated?.description ?? fallback?.description ?? field.description,
        enumLabels:
          choices &&
          Object.fromEntries(
            choices.map((value) => [
              value,
              own(translated?.enumLabels, value) ?? own(fallback?.enumLabels, value) ?? value,
            ]),
          ),
      };
    }),
  };
}
