import type { i18n } from "i18next";
import { applicationLocales } from "@/i18n/locales";
import { COLOR_GROUPS } from "@/lib/prefs/colors";
import { searchText } from "@/lib/search/query";

/** Index translated headings and picker labels once the settings catalogues have loaded. */
export function createColorSearch(i18n: i18n) {
  const translations = applicationLocales.map((language) => i18n.getFixedT(language));
  const heading = translations.map((t) => t("themes.customize")).join(" ");
  const groups = Object.keys(COLOR_GROUPS) as (keyof typeof COLOR_GROUPS)[];
  const entries = groups.flatMap((group) => {
    const name = translations.map((t) => t(`themes.${group}`)).join(" ");
    return COLOR_GROUPS[group].map((region) => ({
      region,
      text: searchText(
        [
          `appearance.colors.${region}`,
          heading,
          name,
          ...translations.map((t) => t(`color.region.${region}`)),
        ].join(" "),
      ),
    }));
  });
  const text = entries.map((entry) => entry.text).join(" ");
  return (terms: readonly string[]) => {
    const matches = entries
      .filter((entry) => terms.every((term) => entry.text.includes(term)))
      .map((entry) => entry.region);
    return {
      text,
      matches:
        matches.length && (matches.length < entries.length || terms.includes("appearance.colors"))
          ? matches
          : undefined,
    };
  };
}
