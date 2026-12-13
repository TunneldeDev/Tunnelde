import i18n, { type BackendModule } from "i18next";
import { initReactI18next } from "react-i18next";

import type { ResolvedLanguage } from "@/lib/prefs/appearance";
import { applicationLocales, fallbackLocale, type ApplicationLocale } from "./locales";
import fallbackCatalogue from "./en-US.json";

type Catalogue = Record<string, unknown>;
type CatalogueModule = { default: Catalogue };

const loaders: Record<ApplicationLocale, () => Promise<CatalogueModule>> = {
  "en-US": async () => ({ default: fallbackCatalogue }),
  "zh-CN": () => import("./zh-CN.json"),
  "zh-TW": () => import("./zh-TW.json"),
  "ja-JP": () => import("./ja-JP.json"),
  "ko-KR": () => import("./ko-KR.json"),
  "de-DE": () => import("./de-DE.json"),
  "fr-FR": () => import("./fr-FR.json"),
  "es-ES": () => import("./es-ES.json"),
  "pt-BR": () => import("./pt-BR.json"),
  "ru-RU": () => import("./ru-RU.json"),
};

const catalogues: Partial<Record<ApplicationLocale, Catalogue>> = {
  [fallbackLocale]: fallbackCatalogue,
};

export const resources: Partial<Record<ApplicationLocale, { translation: Catalogue }>> = {
  [fallbackLocale]: { translation: fallbackCatalogue },
};

const loading = new Map<ApplicationLocale, Promise<Catalogue>>();

async function loadCatalogue(locale: ApplicationLocale): Promise<Catalogue> {
  const existing = catalogues[locale];
  if (existing) return existing;
  const pending =
    loading.get(locale) ??
    loaders[locale]().then((module) => module.default).finally(() => loading.delete(locale));
  loading.set(locale, pending);
  const catalogue = await pending;
  catalogues[locale] = catalogue;
  resources[locale] = { translation: catalogue };
  i18n.addResourceBundle(locale, "translation", catalogue, true, true);
  return catalogue;
}

export async function loadAllCatalogues(): Promise<void> {
  await Promise.all(applicationLocales.map((locale) => loadCatalogue(locale)));
  for (const locale of Object.keys(resources)) delete resources[locale as ApplicationLocale];
  for (const locale of applicationLocales) resources[locale] = { translation: catalogues[locale]! };
}

const catalogueBackend: BackendModule = {
  type: "backend",
  init: () => undefined,
  read(language, namespace, callback) {
    if (namespace !== "translation" || !applicationLocales.includes(language as ApplicationLocale)) {
      callback(new Error(`Unsupported translation catalogue: ${language}/${namespace}`), false);
      return;
    }
    void loadCatalogue(language as ApplicationLocale).then(
      (catalogue) => callback(null, catalogue),
      (cause: unknown) =>
        callback(cause instanceof Error ? cause : new Error(String(cause)), false),
    );
  },
};

void i18n.use(initReactI18next).use(catalogueBackend).init({
  resources,
  partialBundledLanguages: true,
  lng: fallbackLocale,
  fallbackLng: fallbackLocale,
  supportedLngs: applicationLocales,
  interpolation: { escapeValue: false },
  returnNull: false,
});

export function setLanguage(language: ResolvedLanguage): Promise<void> {
  if (typeof document !== "undefined") document.documentElement.lang = language;
  return loadCatalogue(language).then(() => {
    if (i18n.resolvedLanguage !== language) return i18n.changeLanguage(language).then(() => undefined);
  });
}

export default i18n;
