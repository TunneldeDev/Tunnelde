import { applicationLocales } from "@/i18n/locales";
import { Resizer } from "@/components/layout/Resizer";
import { Button } from "@/components/ui/form/Button";
import { SearchToolbar } from "@/components/ui/layout/SearchToolbar";
import { DiagnosticNotice } from "@/components/ui/overlay/DiagnosticNotice";
import { matchingConfigurationFields } from "@/features/plugins/configuration/data/search";
import { PanelViewBoundary } from "@/lib/panels/state/viewBoundary";
import { COLOR_REGIONS } from "@/lib/prefs/colors";
import { matchesSearch, toggleSearchFilter } from "@/lib/search/query";
import { ChevronRight, RotateCcw, Search } from "lucide-react";
import { Fragment, type CSSProperties } from "react";
import {
  SECTION_LABELS,
  SETTINGS_GROUPS,
  SETTINGS_SEARCH_FIELDS,
  SETTINGS_SECTIONS,
} from "./catalog";
import { PreferenceFieldsView } from "./components/PreferenceFieldsView";
import { SettingsJsonButton } from "./components/SettingsJsonButton";
import { SettingsNavigation } from "./components/SettingsNavigation";
import { SettingsResults } from "./components/SettingsResults";
import { matchesPluginSecuritySettings, matchesSecuritySettings } from "./data/securitySearch";
import { specialSettingsNavigation } from "./data/specialNavigation";
import { pluginNavigation } from "./data/pluginNavigation";
import { preferenceMetadata, protectedPreference } from "./data/preferenceMetadata";
import type { SettingsPageServices } from "./runtime/settingsPageServices";
import { useSettingsPage } from "./runtime/useSettingsPage";

export function SettingsPageView(props: { visible?: boolean; services: SettingsPageServices }) {
  const {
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
    showPlugin,
    pluginAnchor,
    navigateTo,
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
    navigationGroup,
    setNavigationGroup,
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
  } = useSettingsPage(props);

  return (
    <div className="page settings">
      {services.renderProfiles({
        hasDraft: cssDraft !== null && cssDraft !== settings.userCss,
        onApplied: () => {
          setCssDraft(null);
          clearNumberDrafts(definitions.map((definition) => definition.key));
        },
      })}
      <SearchToolbar
        className="settings-toolbar"
        aria-label={t("settings.search")}
        placeholder={t("settings.search")}
        value={query}
        onChange={setQuery}
        fields={SETTINGS_SEARCH_FIELDS}
        actions={
          <>
            <label className="settings-modified-filter">
              <input
                type="checkbox"
                checked={modifiedRequested}
                onChange={(event) => {
                  setModifiedOnly(event.target.checked);
                  if (
                    !event.target.checked &&
                    search.filters.some(
                      (term) =>
                        !term.exclude && term.key === "is" && term.values.includes("modified"),
                    )
                  )
                    setQuery(toggleSearchFilter(query, "@is", "modified", true));
                }}
              />
              {t("settings.modifiedOnly")}
              <span>{definitions.filter(isModified).length}</span>
            </label>
            <SettingsJsonButton services={services} />
          </>
        }
      />
      <div className="settings-save-state" role="status">
        {error ? (
          <span className="settings-message is-error">{error}</span>
        ) : (
          t(
            selectedPlugin && section === "plugins" && !filtering
              ? "configuration.saveHint"
              : saving
                ? "settings.saving"
                : "settings.autoSavedHint",
          )
        )}
      </div>
      <div
        className="settings__content"
        ref={content}
        style={{ "--settings-nav-width": `${navWidth}px` } as CSSProperties}
      >
        <SettingsNavigation
          depth={settings.settingsNavigationDepth}
          activeId={
            filtering
              ? null
              : section === "plugins"
                ? selectedPlugin
                  ? "settings-plugin-configuration-" +
                    selectedPlugin.pluginId +
                    (selectedPlugin.groupId ? "-" + selectedPlugin.groupId : "")
                  : (pluginAnchor ?? section)
                : navigationGroup?.section === section
                  ? navigationGroup.id
                  : section
          }
          nodes={SETTINGS_SECTIONS.map((item) => ({
            id: item,
            label: t(SECTION_LABELS[item]),
            onSelect: () => {
              setNavigationGroup(null);
              showSection(item);
            },
            childrenClassName:
              item === "plugins" ? "settings__nav-children" : "settings__nav-group--preferences",
            children:
              filtering || item !== section
                ? undefined
                : item === "plugins"
                  ? pluginNavigation({
                      plugins,
                      sources: pluginSources,
                      t,
                      locale: i18n.language,
                      onAnchor: showPluginAnchor,
                      onPlugin: showPlugin,
                    })
                  : (specialSettingsNavigation(item, t, (anchor) => {
                      setNavigationGroup({ section: item, id: anchor });
                      navigateTo(anchor);
                    }) ??
                    SETTINGS_GROUPS[item]?.map((group) => ({
                      id: `${item}-${group.id}`,
                      label: t(group.label),
                      controls: `${settingsId}-${group.id}`,
                      onSelect: () => {
                        setNavigationGroup({ section: item, id: `${item}-${group.id}` });
                        navigateTo(`${settingsId}-${group.id}`);
                      },
                    }))),
          }))}
        />
        <Resizer
          value={navWidth}
          min={150}
          max={360}
          edge="right"
          label={t("settings.resizeNavigation")}
          onChange={(width) =>
            content.current?.style.setProperty("--settings-nav-width", `${width}px`)
          }
          onCommit={setNavWidth}
        />
        <div className="settings__body" ref={body}>
          <PanelViewBoundary
            propagate={staged}
            domain="settings"
            operation="renderResults"
            resetKey={query + "\0" + String(modifiedOnly) + "\0" + section}
            fallback={(event, retry) => (
              <DiagnosticNotice
                event={event}
                retry={retry}
                clear={filtering ? clearFilters : undefined}
              />
            )}
          >
            <SettingsResults
              render={() => {
                const configurationCount = modifiedOnly
                  ? 0
                  : plugins.reduce(
                      (count, plugin) =>
                        count + matchingConfigurationFields(plugin, query, i18n.language).length,
                      0,
                    );
                const storageText = [
                  "storage",
                  "migration",
                  ...applicationLocales.flatMap((language) => {
                    const translate = i18n.getFixedT(language);
                    return [
                      translate("storage.title"),
                      translate("storage.description"),
                      translate("storage.searchTerms"),
                    ];
                  }),
                ]
                  .join(" ")
                  .toLocaleLowerCase();
                const showClients =
                  !modifiedRequested &&
                  (!filtering
                    ? section === "network"
                    : matchesSearch(
                        search,
                        [
                          "ssh vnc telnet rdp serial putty tigervnc remmina mstsc",
                          ...applicationLocales.flatMap((language) => {
                            const translate = i18n.getFixedT(language);
                            return [
                              translate("connectionClients.title"),
                              translate("connectionMethods.serial"),
                            ];
                          }),
                        ]
                          .join(" ")
                          .toLocaleLowerCase(),
                        { section: "network", id: "connectionClients", is: [] },
                      ));
                const showStorage =
                  !modifiedRequested &&
                  (!filtering
                    ? section === "advanced"
                    : matchesSearch(search, storageText, {
                        section: "advanced",
                        id: "storage",
                        is: [],
                      }));
                const showSecurity =
                  filtering && !modifiedRequested && matchesSecuritySettings(search, i18n);
                const showPluginSecurity =
                  filtering && !modifiedRequested && matchesPluginSecuritySettings(search, i18n);
                const showHabits =
                  !modifiedRequested &&
                  (!filtering
                    ? section === "habits"
                    : matchesSearch(
                        search,
                        [
                          "habits",
                          ...applicationLocales.flatMap((language) => {
                            const translate = i18n.getFixedT(language);
                            return [
                              translate("habits.title"),
                              translate("habits.description"),
                              translate("habits.choose"),
                            ];
                          }),
                        ]
                          .join(" ")
                          .toLocaleLowerCase(),
                        { section: "habits", id: "habits", is: [] },
                      ));
                const visible = definitions.filter((item) => {
                  if (
                    !filtering &&
                    (item.section !== section || (section === "plugins" && selectedPlugin))
                  )
                    return false;
                  if (modifiedOnly && !isModified(item)) return false;
                  const text = [
                    item.key,
                    ...applicationLocales.flatMap((language) => {
                      const translate = i18n.getFixedT(language);
                      return [
                        translate(item.label),
                        translate(SECTION_LABELS[item.section]),
                        ...(SETTINGS_GROUPS[item.section] ?? [])
                          .filter((group) => group.keys.includes(item.key))
                          .map((group) => translate(group.label)),
                        item.hint ? translate(item.hint) : "",
                        ...(item.key === "colors"
                          ? COLOR_REGIONS.map((region) => translate(`color.region.${region}`))
                          : []),
                        ...(item.options ?? []).map((option) =>
                          option.literal ? option.label : translate(option.label),
                        ),
                      ];
                    }),
                  ]
                    .join(" ")
                    .toLocaleLowerCase();
                  return matchesSearch(search, text, {
                    section: item.section,
                    id: item.key,
                    is: isModified(item) ? ["modified"] : [],
                  });
                });
                return (
                  <>
                    {filtering ? (
                      <div className="settings-results">
                        <span>
                          {t("settings.resultCount", {
                            count:
                              visible.length +
                              Number(showClients) +
                              Number(showStorage) +
                              Number(showHabits) +
                              Number(showSecurity) +
                              Number(showPluginSecurity) +
                              configurationCount,
                          })}
                        </span>
                        <Button size="sm" variant="ghost" onClick={clearFilters}>
                          {t("settings.clearFilters")}
                        </Button>
                      </div>
                    ) : null}
                    {SETTINGS_SECTIONS.filter(
                      (item) =>
                        visible.some((definition) => definition.section === item) ||
                        (item === "network" && showClients) ||
                        (item === "advanced" && showStorage) ||
                        (item === "habits" && showHabits) ||
                        (item === "security" && showSecurity) ||
                        (item === "plugins" && showPluginSecurity) ||
                        (!filtering && item === section),
                    ).map((item) => (
                      <section
                        className="settings-section"
                        key={item}
                        aria-label={t(SECTION_LABELS[item])}
                      >
                        <div className="settings-section__head">
                          <h2 className="settings-section__title">{t(SECTION_LABELS[item])}</h2>
                          {item !== "habits" &&
                          item !== "security" &&
                          item !== "plugins" &&
                          item !== "shortcuts" &&
                          item !== "about" ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={
                                (item === "updates" && updatesBusy) ||
                                !definitions.some(
                                  (definition) =>
                                    definition.section === item && isModified(definition),
                                )
                              }
                              leading={<RotateCcw size={13} />}
                              onClick={() => resetSection(item)}
                            >
                              {t("settings.restoreCategory")}
                            </Button>
                          ) : null}
                        </div>
                        <div className="settings-section__body">
                          {item === "files" && !filtering ? (
                            <p className="settings-section__intro">
                              {t("settings.filePaneDefaultsHint")}
                            </p>
                          ) : null}
                          {item === "security" ? (
                            <>
                              {services.renderSpecial("security")}
                              {services.renderSpecial("knownHosts", { expanded: filtering })}
                            </>
                          ) : null}
                          {item === "plugins" && showPluginSecurity ? (
                            <div id="settings-plugin-security-search" className="settings-anchor">
                              {services.renderSpecial("pluginSecurity", { expanded: true })}
                            </div>
                          ) : null}
                          {item === "habits" ? services.renderSpecial("habits") : null}
                          {item === "plugins" && !filtering && !selectedPlugin
                            ? services.renderSpecial("plugins")
                            : null}
                          {item === "about" && !filtering ? services.renderSpecial("about") : null}
                          {item === "updates" && !filtering
                            ? services.renderSpecial("updates")
                            : null}
                          {visible
                            .filter(
                              (definition) =>
                                definition.section === item && protectedPreference(definition),
                            )
                            .map((definition) =>
                              definition.kind === "uiProviders" ? (
                                <Fragment key={definition.key}>
                                  {services.renderSpecial("uiProviders", {
                                    expanded:
                                      filtering ||
                                      pluginAnchor === "settings-plugin-mounts" ||
                                      (!!pluginAnchor &&
                                        pluginAnchor.startsWith("settings-plugin-provider")),
                                    children: visible.some(
                                      (candidate) => candidate.kind === "mountHostDetails",
                                    )
                                      ? services.renderSpecial("mountHostDetails")
                                      : null,
                                  })}
                                </Fragment>
                              ) : definition.kind === "mountHostDetails" &&
                                !visible.some((candidate) => candidate.kind === "uiProviders") ? (
                                <Fragment key={definition.key}>
                                  {services.renderSpecial("mountHostDetails")}
                                </Fragment>
                              ) : definition.key === "editorDraftRecovery" ? (
                                <Fragment key={definition.key}>
                                  {services.renderProtectedRow({
                                    definition,
                                    settings,
                                    defaults,
                                    onReset: () => resetOne(definition),
                                    resetVersion: resetVersions[definition.key] ?? 0,
                                    theme,
                                  })}
                                </Fragment>
                              ) : definition.kind === "network" ? (
                                <Fragment key={definition.key}>
                                  {services.renderSpecial("network")}
                                </Fragment>
                              ) : definition.kind === "shortcuts" ||
                                (definition.kind === "shortcutRules" &&
                                  filtering &&
                                  visible.find(
                                    (candidate) =>
                                      candidate.section === item &&
                                      candidate.kind === "shortcutRules",
                                  ) === definition &&
                                  !visible.some(
                                    (candidate) =>
                                      candidate.section === item && candidate.kind === "shortcuts",
                                  )) ? (
                                <div key={definition.key} data-setting="keyboardShortcuts">
                                  {services.renderSpecial("shortcuts")}
                                </div>
                              ) : null,
                            )}
                          {visible.some(
                            (definition) =>
                              definition.section === item && !protectedPreference(definition),
                          )
                            ? services.renderPreferenceSurface({
                                section: item,
                                query,
                                modifiedOnly: modifiedRequested,
                                visible: visiblePage,
                                fields: preferenceMetadata(
                                  visible.filter((definition) => definition.section === item),
                                  t,
                                  isModified,
                                ),
                                children: (
                                  <PreferenceFieldsView
                                    services={services.fields}
                                    section={item}
                                    definitions={visible.filter(
                                      (definition) =>
                                        definition.section === item &&
                                        !protectedPreference(definition),
                                    )}
                                    settings={settings}
                                    defaults={defaults}
                                    filtering={filtering}
                                    settingsId={settingsId}
                                    resetVersions={resetVersions}
                                    theme={theme}
                                    cssDraft={cssDraft}
                                    setCssDraft={setCssDraft}
                                    onReset={resetOne}
                                    isModified={isModified}
                                  />
                                ),
                              })
                            : null}
                          {item === "network" && showClients ? (
                            <div
                              id="settings-network-clients"
                              className="settings-anchor"
                              data-settings-group="connection-clients"
                            >
                              {services.renderSpecial("connectionClients")}
                            </div>
                          ) : null}
                          {item === "advanced" && showStorage ? (
                            <details
                              id={`${settingsId}-storage`}
                              className="settings-preference-group settings-preference-group--collapsible"
                              data-settings-group="storage"
                              open={filtering || undefined}
                            >
                              <summary>
                                <ChevronRight size={14} aria-hidden="true" />
                                <h3 className="settings-preference-group__title">
                                  {t("storage.title")}
                                </h3>
                              </summary>
                              <div className="settings-preference-group__body">
                                {services.renderSpecial("storage")}
                              </div>
                            </details>
                          ) : null}
                          {!filtering && item === "advanced" ? (
                            <>
                              {services.renderSpecial("logs")}
                              <div className="settings-actions">
                                <Button
                                  variant="ghost-danger"
                                  leading={<RotateCcw size={14} />}
                                  onClick={() =>
                                    confirm({
                                      title: t("settings.resetAll"),
                                      body: t("settings.resetConfirm"),
                                      confirmLabel: t("common.reset"),
                                      danger: true,
                                      onConfirm: () => {
                                        clearNumberDrafts(
                                          definitions.map((definition) => definition.key),
                                        );
                                        setCssDraft(null);
                                        void reset();
                                      },
                                    })
                                  }
                                >
                                  {t("settings.resetAll")}
                                </Button>
                              </div>
                            </>
                          ) : null}
                        </div>
                      </section>
                    ))}
                    {services.renderConfiguration({
                      query,
                      selection: filtering ? null : selectedPlugin,
                      hidden: !(
                        (!filtering && section === "plugins") ||
                        (filtering && configurationCount > 0)
                      ),
                      visible:
                        visiblePage &&
                        ((!filtering && section === "plugins") ||
                          (filtering && configurationCount > 0)),
                    })}
                    {filtering &&
                    visible.length === 0 &&
                    !showClients &&
                    !showStorage &&
                    !showSecurity &&
                    !showPluginSecurity &&
                    !showHabits &&
                    !configurationCount ? (
                      <div className="settings-empty">
                        <Search size={24} aria-hidden="true" />
                        <p>{t("common.noResults")}</p>
                        <Button variant="ghost" onClick={clearFilters}>
                          {t("settings.clearFilters")}
                        </Button>
                      </div>
                    ) : null}
                  </>
                );
              }}
            />
          </PanelViewBoundary>
        </div>
      </div>
    </div>
  );
}
