import type { SettingsPatch } from "@/lib/api/types";
import { usePanelStaged } from "@/lib/panels/state/interaction";
import { sameSettings as samePreference } from "@/lib/prefs/profiles";
import { useResolvedTheme } from "@/lib/prefs/useResolvedTheme";
import { parseSearchQuery } from "@/lib/search/query";
import type { SettingsSection } from "@/store/workspace/navigation";
import { useId, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  SECTION_LABELS,
  SETTINGS_CATALOG,
  SETTINGS_SEARCH_FIELDS,
  type SettingDefinition,
} from "../catalog";
import type { SettingsPageServices } from "./settingsPageServices";

export function useSettingsPage({
  visible: visiblePage = true,
  services,
}: {
  visible?: boolean;
  services: SettingsPageServices;
}) {
  const { t, i18n } = useTranslation();
  const staged = usePanelStaged();
  const data = services.useData();
  const {
    plugins,
    pluginSources,
    settings,
    defaults,
    platform,
    error,
    saving,
    updatesBusy,
    section,
    settingsRequest,
    shortcutRequest,
  } = data;
  const theme = useResolvedTheme(settings.theme);
  const { update, reset, confirm, selectSection } = services;
  const [query, setQuery] = services.useViewState("settings:query", "");
  const [pluginSelection, setPluginSelection] = services.useViewState<{
    pluginId: string;
    groupId?: string;
  } | null>("settings:pluginSelection", null);
  const [pluginAnchor, setPluginAnchor] = services.useViewState<string | null>(
    "settings:pluginAnchor",
    null,
  );
  const [navWidth, setNavWidth] = services.useViewState("settings:navigationWidth", 192);
  const selectedPlugin = plugins.some((plugin) => plugin.id === pluginSelection?.pluginId)
    ? pluginSelection
    : null;
  const [modifiedOnly, setModifiedOnly] = services.useViewState("settings:modified", false);
  const [seenSettingsRequest, setSeenSettingsRequest] = services.useViewState(
    "settings:seenRequest",
    settingsRequest,
  );
  const [seenShortcutRequest, setSeenShortcutRequest] = services.useViewState(
    "settings:seenShortcutRequest",
    shortcutRequest,
  );

  useLayoutEffect(() => {
    // Explicit navigation must reveal its destination, including repeat requests
    // for the current category. Merely switching tabs preserves the search.
    if (settingsRequest !== seenSettingsRequest) {
      setSeenSettingsRequest(settingsRequest);
      setPluginSelection(null);
      setQuery("");
      setModifiedOnly(false);
    }
  }, [
    settingsRequest,
    seenSettingsRequest,
    setSeenSettingsRequest,
    setQuery,
    setModifiedOnly,
    setPluginSelection,
  ]);

  useLayoutEffect(() => {
    if (shortcutRequest !== seenShortcutRequest) {
      setSeenShortcutRequest(shortcutRequest);
      setQuery("");
      setModifiedOnly(false);
    }
  }, [shortcutRequest, seenShortcutRequest, setSeenShortcutRequest, setQuery, setModifiedOnly]);
  const [cssDraft, setCssDraft] = services.useViewState<string | null>("settings:css", null);
  const [resetVersions, setResetVersions] = services.useViewState<Record<string, number>>(
    "settings:resetVersions",
    {},
  );
  const body = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const settingsId = useId();

  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [section, query, modifiedOnly, settingsRequest]);

  useLayoutEffect(() => {
    if (section !== "plugins" || !pluginAnchor) return;
    const scroller = body.current;
    const target = scroller
      ? Array.from(scroller.querySelectorAll<HTMLElement>("[id]")).find(
          (element) => element.id === pluginAnchor,
        )
      : null;
    if (scroller && target && scroller.contains(target))
      scroller.scrollTop =
        target.offsetTop - (parseFloat(getComputedStyle(target).scrollMarginTop) || 0);
  }, [section, pluginAnchor, pluginSelection]);
  const clearNumberDrafts = (keys: readonly string[]) =>
    setResetVersions((previous) => {
      const next = { ...previous };
      for (const key of keys) next[key] = (next[key] ?? 0) + 1;
      return next;
    });
  const filtering = Boolean(query.trim()) || modifiedOnly;
  const definitions = SETTINGS_CATALOG.filter(
    (item) => !(item.hideOnMac && platform === "macos") && (!item.macOnly || platform === "macos"),
  );
  const isModified = (item: SettingDefinition) =>
    !samePreference(settings[item.key], defaults[item.key]) ||
    (item.key === "userCss" && cssDraft !== null && cssDraft !== settings.userCss);
  const search = parseSearchQuery(query, SETTINGS_SEARCH_FIELDS);
  const modifiedRequested =
    modifiedOnly ||
    search.filters.some(
      (term) => !term.exclude && term.key === "is" && term.values.includes("modified"),
    );
  const resetOne = (definition: SettingDefinition) => {
    clearNumberDrafts([definition.key]);
    if (definition.key === "userCss") setCssDraft(null);
    void update({ [definition.key]: defaults[definition.key] } as SettingsPatch);
  };
  const resetSection = (target: SettingsSection) => {
    const items = definitions.filter((item) => item.section === target);
    confirm({
      title: t("settings.restoreSection", { name: t(SECTION_LABELS[target]) }),
      body: t("settings.restoreSectionConfirm", { name: t(SECTION_LABELS[target]) }),
      confirmLabel: t("common.reset"),
      onConfirm: () => {
        clearNumberDrafts(items.map((definition) => definition.key));
        if (target === "advanced") setCssDraft(null);
        void update(
          Object.fromEntries(items.map((item) => [item.key, defaults[item.key]])) as SettingsPatch,
        );
      },
    });
  };
  const clearFilters = () => {
    setQuery("");
    setModifiedOnly(false);
  };
  const showSection = (target: SettingsSection) => {
    selectSection(target);
    setPluginSelection(null);
    setPluginAnchor(null);
    clearFilters();
  };
  const showPluginAnchor = (anchor: string) => {
    selectSection("plugins");
    setPluginSelection(null);
    setPluginAnchor(anchor);
    clearFilters();
  };
  return {
    visiblePage,
    services,
    t,
    i18n,
    staged,
    plugins,
    pluginSources,
    settings,
    defaults,
    error,
    saving,
    updatesBusy,
    section,
    theme,
    reset,
    confirm,
    query,
    setQuery,
    setPluginSelection,
    pluginAnchor,
    setPluginAnchor,
    navWidth,
    setNavWidth,
    selectedPlugin,
    modifiedOnly,
    setModifiedOnly,
    cssDraft,
    setCssDraft,
    resetVersions,
    body,
    content,
    settingsId,
    clearNumberDrafts,
    filtering,
    definitions,
    isModified,
    search,
    modifiedRequested,
    resetOne,
    resetSection,
    clearFilters,
    showSection,
    showPluginAnchor,
  };
}
