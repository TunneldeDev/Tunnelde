import { describe, expect, it } from "vitest";
import localeCases from "../../../../fixtures/plugin-localization-locales.json";
import { isPluginLocalizationLocale } from "@/features/plugins/configuration/data/locale";
import { localizeConfiguration } from "@/features/plugins/configuration/data/localization";
import { matchingConfigurationFields } from "@/features/plugins/configuration/data/search";
import type { ConfigurationPlugin } from "@/features/plugins/configuration/data/services";

const plugin: ConfigurationPlugin = {
  id: "formatter",
  name: "Formatter",
  configuration: {
    version: 1,
    groups: [{ id: "general", title: "General" }],
    fields: [
      {
        id: "indentation",
        group: "general",
        title: "Indentation",
        description: "Choose indentation",
        default: "editor",
        schema: { type: "string", maxLength: 32, enum: ["editor", "tabs", "", "__proto__"] },
      },
      {
        id: "flag",
        group: "general",
        title: "Enabled",
        default: false,
        schema: { type: "boolean" },
      },
    ],
  },
  localization: {
    version: 1,
    locales: {
      zh: {
        configuration: {
          groups: { general: { title: "通用" } },
          fields: {
            indentation: {
              title: "缩进",
              description: "选择缩进",
              enumLabels: { editor: "遵循编辑器", tabs: "制表符" },
            },
          },
        },
      },
      "zh-CN": {
        configuration: {
          fields: {
            indentation: { title: "中文缩进", enumLabels: { editor: "采用编辑器", "": "空值" } },
          },
        },
      },
    },
  },
};

describe("plugin configuration localization", () => {
  it("uses per-string exact locale, base language and literal fallbacks without mutating the schema", () => {
    const original = JSON.stringify(plugin);
    const localized = localizeConfiguration(plugin, "ZH-cn")!;
    expect(localized.groups[0]?.title).toBe("通用");
    expect(localized.fields[0]).toMatchObject({
      title: "中文缩进",
      description: "选择缩进",
      enumLabels: { editor: "采用编辑器", tabs: "制表符", "": "空值" },
    });
    expect(localized.fields[0]?.enumLabels?.["__proto__"]).toBe("__proto__");
    expect(localized.fields[1]?.title).toBe("Enabled");
    expect(localizeConfiguration(plugin, "zh-TW")?.fields[0]?.title).toBe("缩进");
    expect(localizeConfiguration(plugin, "fr-FR")?.fields[0]?.title).toBe("Indentation");
    expect(
      localizeConfiguration({ ...plugin, localization: undefined }, "zh-CN")?.fields[0]?.title,
    ).toBe("Indentation");
    expect(localizeConfiguration({ configuration: null }, "zh-CN")).toBeNull();
    expect(JSON.stringify(plugin)).toBe(original);
  });

  it("searches localized titles, descriptions and enum labels together with original strings and IDs", () => {
    for (const query of [
      "中文缩进",
      "选择缩进",
      "采用编辑器",
      "制表符",
      "Indentation",
      "@group:通用",
      "@id:indentation",
      "@plugin:formatter",
    ]) {
      expect(
        matchingConfigurationFields(plugin, query, "zh-CN").map((field) => field.id),
      ).toContain("indentation");
    }
    expect(matchingConfigurationFields(plugin, "采用编辑器", "en-US")).toEqual([]);
    expect(matchingConfigurationFields(plugin, "@group:missing", "zh-CN")).toEqual([]);
  });

  it("validates the same bounded BCP47 locale cases as the native manifest", () => {
    for (const locale of localeCases.valid)
      expect(isPluginLocalizationLocale(locale), locale).toBe(true);
    for (const locale of [...localeCases.invalid, "en\n", "en\u202e"])
      expect(isPluginLocalizationLocale(locale), locale).toBe(false);
  });
});
