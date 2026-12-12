import { Resizer } from "@/components/layout/Resizer";
import { Button } from "@/components/ui/form/Button";
import { SearchToolbar } from "@/components/ui/layout/SearchToolbar";
import { DiagnosticNotice } from "@/components/ui/overlay/DiagnosticNotice";
import { matchingConfigurationFields } from "@/features/plugins/configuration/data/search";
import { PanelViewBoundary } from "@/lib/panels/viewBoundary";
import { COLOR_REGIONS } from "@/lib/prefs/colors";
import { matchesSearch, toggleSearchFilter } from "@/lib/search/query";
import { cn } from "@/lib/text/format";
import { ChevronRight, RotateCcw, Search } from "lucide-react";
import { Fragment, type CSSProperties } from "react";
import {
  SECTION_LABELS,
  SETTINGS_GROUPS,
  SETTINGS_SEARCH_FIELDS,
  SETTINGS_SECTIONS,
} from "./catalog";
import { PreferenceFieldsView } from "./components/PreferenceFieldsView";
import { SettingsJsonDialog } from "./components/SettingsJsonDialog";
import { SettingsPluginNavigation } from "./components/SettingsPluginNavigation";
import { preferenceMetadata, protectedPreference } from "./data/preferenceMetadata";
import type { SettingsPageServices } from "./settingsPageServices";

/** Full production settings UI; document-owned effects and custom sections are injected. */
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
            <SettingsJsonDialog services={services} settings={settings} />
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
        <nav className="settings__nav" aria-label={t("settings.title")}>
          {SETTINGS_SECTIONS.map((item) => (
            <Fragment key={item}>
              <button
                type="button"
                className={cn("settings__nav-item", !filtering && item === section && "is-active")}
                aria-current={!filtering && item === section ? "page" : undefined}
                onClick={() => showSection(item)}
              >
                {t(SECTION_LABELS[item])}
              </button>
              {!filtering && item === "plugins" && section === "plugins" ? (
                <SettingsPluginNavigation
                  plugins={plugins}
                  sources={pluginSources}
                  selection={selectedPlugin}
                  anchor={pluginAnchor}
                  onAnchor={showPluginAnchor}
                  onPlugin={(selection, anchor) => {
                    setPluginAnchor(anchor);
                    setPluginSelection(selection);
                  }}
                />
              ) : null}
              {!filtering && item === section && (SETTINGS_GROUPS[item]?.length ?? 0) > 0 ? (
                <div className="settings__nav-group settings__nav-group--preferences">
                  {(SETTINGS_GROUPS[item] ?? []).map((group) => (
                    <button
                      type="button"
                      key={group.id}
                      className="settings__nav-item settings__nav-item--child"
                      aria-controls={`${settingsId}-${group.id}`}
                      onClick={() => {
                        const scroller = body.current;
                        const target = scroller?.ownerDocument.getElementById(
                          `${settingsId}-${group.id}`,
                        );
                        if (!scroller || !target || !scroller.contains(target)) return;
                        // scrollIntoView also scrolls clipped application ancestors.
                        // Local layout offsets remain correct inside a scaled iframe.
                        const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
                        scroller.scrollTop = target.offsetTop - margin;
                      }}
                    >
                      {t(group.label)}
                    </button>
                  ))}
                </div>
              ) : null}
            </Fragment>
          ))}
        </nav>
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
                      (count, plugin) => count + matchingConfigurationFields(plugin, query).length,
                      0,
                    );
                const storageText = [
                  "storage",
                  "migration",
                  ...["en-US", "zh-CN"].flatMap((language) => {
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
                  filtering &&
                  !modifiedRequested &&
                  matchesSearch(
                    search,
                    [
                      "security",
                      "2fa",
                      "totp",
                      ...["en-US", "zh-CN"].flatMap((language) => {
                        const translate = i18n.getFixedT(language);
                        return [
                          translate("appSecurity.title"),
                          translate("appSecurity.storage"),
                          translate("appSecurity.protection"),
                          translate("appSecurity.currentPassword"),
                          translate("appSecurity.totp"),
                          translate("appSecurity.idle"),
                        ];
                      }),
                    ]
                      .join(" ")
                      .toLocaleLowerCase(),
                    { section: "security", id: "security", is: [] },
                  );
                const showHabits =
                  !modifiedRequested &&
                  (!filtering
                    ? section === "habits"
                    : matchesSearch(
                        search,
                        [
                          "habits",
                          ...["en-US", "zh-CN"].flatMap((language) => {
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
                    ...["en-US", "zh-CN"].flatMap((language) => {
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
                              Number(showStorage) +
                              Number(showHabits) +
                              Number(showSecurity) +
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
                        (item === "advanced" && showStorage) ||
                        (item === "habits" && showHabits) ||
                        (item === "security" && showSecurity) ||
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
                          {item === "security" ? services.renderSpecial("security") : null}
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
                    {filtering && visible.length === 0 && !showStorage && !configurationCount ? (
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

function SettingsResults({ render }: { render: () => React.ReactNode }) {
  return render();
}

import { useSettingsPage } from "./useSettingsPage";
