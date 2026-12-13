import { afterEach, expect, it } from "vitest";
import { createInstance } from "i18next";
import i18n, { loadAllCatalogues, resources, setLanguage } from "@/i18n/i18n";
import { applicationLocales, languageChoices, localeNames } from "@/i18n/locales";
import { SETTINGS_CATALOG } from "@/features/settings/catalog";

afterEach(() => setLanguage("en-US"));

it("bundles and exposes every registered locale through settings and i18next", async () => {
  await loadAllCatalogues();
  expect(applicationLocales).toEqual([
    "en-US",
    "zh-CN",
    "zh-TW",
    "ja-JP",
    "ko-KR",
    "de-DE",
    "fr-FR",
    "es-ES",
    "pt-BR",
    "ru-RU",
  ]);
  expect(Object.keys(resources)).toEqual(applicationLocales);
  const language = SETTINGS_CATALOG.find((setting) => setting.key === "language")!;
  expect(language.options?.map((choice) => choice.value)).toEqual(languageChoices);
  for (const locale of applicationLocales) {
    expect(localeNames[locale].name.trim()).toBeTruthy();
    await setLanguage(locale);
    expect(i18n.resolvedLanguage).toBe(locale);
    expect(document.documentElement.lang).toBe(locale);
    const instance = createInstance();
    await instance.init({ lng: locale, resources, fallbackLng: false });
    for (const count of [0, 1, 2, 5, 21, 1_000_000]) {
      const result = instance.t("status.connections", { count });
      expect(result).not.toContain("{{");
      expect(result).not.toBe("status.connections");
      expect(result).toContain(String(count));
    }
  }
});

it("provides navigation depth and JSON editor messages directly in every application catalogue", () => {
  const keys = [
    "settingsNavigationDepth",
    "settingsNavigationDepthHint",
    "navigationDepthFull",
    "jsonHint",
    "jsonChanged",
    "jsonReload",
    "jsonReplace",
    "jsonReviewTitle",
    "jsonCurrent",
  ];
  for (const locale of applicationLocales) {
    for (const key of keys) {
      const message = i18n.getResource(locale, "translation", `settings.${key}`);
      expect(typeof message, `${locale}: settings.${key}`).toBe("string");
      expect(message.trim()).not.toBe("");
      if (locale !== "en-US")
        expect(message).not.toBe(i18n.getResource("en-US", "translation", `settings.${key}`));
    }
  }
});
