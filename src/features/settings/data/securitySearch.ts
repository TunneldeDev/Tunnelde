import type { i18n } from "i18next";
import { applicationLocales } from "@/i18n/locales";
import { matchesSearch, type SearchQuery } from "@/lib/search/query";

export function matchesSecuritySettings(search: SearchQuery, i18n: i18n) {
  const text = [
    "security 2fa totp trusted known hosts",
    ...applicationLocales.flatMap((language) => {
      const t = i18n.getFixedT(language);
      return [
        t("appSecurity.title"),
        t("appSecurity.storage"),
        t("appSecurity.protection"),
        t("appSecurity.currentPassword"),
        t("appSecurity.totp"),
        t("appSecurity.idle"),
        t("settings.knownHosts"),
        t("settings.knownHostsDescription"),
      ];
    }),
  ]
    .join(" ")
    .toLocaleLowerCase();
  return ["security", "knownHosts"].some((id) =>
    matchesSearch(search, text, { section: "security", id, is: [] }),
  );
}
