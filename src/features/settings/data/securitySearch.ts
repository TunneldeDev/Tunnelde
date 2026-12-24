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

export function matchesPluginSecuritySettings(search: SearchQuery, i18n: i18n) {
  const text = [
    "plugin security restricted mode safe mode permissions approvals recovery",
    ...applicationLocales.flatMap((language) => {
      const t = i18n.getFixedT(language);
      return [
        t("pluginSecurity.title"),
        t("pluginSecurity.restricted"),
        t("pluginSecurity.description"),
        t("pluginSecurity.grants"),
        t("pluginSecurity.nodeWarning"),
        t("pluginSecurity.recoveryHint"),
        t("pluginSecurity.failureHint"),
        t("pluginSecurity.enterRestricted"),
        t("pluginSecurity.review"),
      ];
    }),
  ]
    .join(" ")
    .toLocaleLowerCase();
  return matchesSearch(search, text, {
    section: "plugins",
    id: [
      "settings-plugin-security",
      "settings-plugin-security-restricted",
      "settings-plugin-security-approved",
    ],
    is: [],
  });
}
