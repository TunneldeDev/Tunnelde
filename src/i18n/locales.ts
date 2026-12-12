import registry from "./locales.json";

export type ApplicationLocale = keyof typeof registry;
export const applicationLocales = Object.keys(registry) as ApplicationLocale[];
export const languageChoices = ["system", ...applicationLocales] as const;
export const localeNames = registry;
export const fallbackLocale: ApplicationLocale = "en-US";

export function matchLocale(candidate: string): ApplicationLocale | undefined {
  const value = candidate.trim().replaceAll("_", "-");
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale(value);
  } catch {
    return undefined;
  }
  if (locale.language === "zh") {
    if (locale.script === "Hant") return "zh-TW";
    if (locale.script === "Hans") return "zh-CN";
    return ["TW", "HK", "MO"].includes(locale.region ?? "") ? "zh-TW" : "zh-CN";
  }
  return applicationLocales.find((id) => registry[id].language === locale.language);
}
