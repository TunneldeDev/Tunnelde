import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import type { ResolvedLanguage } from "@/lib/prefs/appearance";
import { applicationLocales, fallbackLocale, type ApplicationLocale } from "./locales";
import catalogue0 from "./en-US.json";
import catalogue1 from "./zh-CN.json";
import catalogue2 from "./zh-TW.json";
import catalogue3 from "./ja-JP.json";
import catalogue4 from "./ko-KR.json";
import catalogue5 from "./de-DE.json";
import catalogue6 from "./fr-FR.json";
import catalogue7 from "./es-ES.json";
import catalogue8 from "./pt-BR.json";
import catalogue9 from "./ru-RU.json";

const catalogues = {
  "en-US": catalogue0,
  "zh-CN": catalogue1,
  "zh-TW": catalogue2,
  "ja-JP": catalogue3,
  "ko-KR": catalogue4,
  "de-DE": catalogue5,
  "fr-FR": catalogue6,
  "es-ES": catalogue7,
  "pt-BR": catalogue8,
  "ru-RU": catalogue9,
} satisfies Record<ApplicationLocale, object>;

export const resources = Object.fromEntries(
  applicationLocales.map((locale) => [locale, { translation: catalogues[locale] }]),
);

void i18n.use(initReactI18next).init({
  resources,
  lng: fallbackLocale,
  fallbackLng: fallbackLocale,
  supportedLngs: applicationLocales,
  interpolation: { escapeValue: false },
  returnNull: false,
});

export function setLanguage(language: ResolvedLanguage): void {
  if (typeof document !== "undefined") document.documentElement.lang = language;
  if (i18n.resolvedLanguage !== language) {
    void i18n.changeLanguage(language);
  }
}

export default i18n;
