import { PLUGIN_SEARCH_FIELDS } from "@/lib/search/definitions";
import { useEffect, useId, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Package,
  Palette,
  Plus,
  Power,
  RefreshCw,
  Settings2,
} from "lucide-react";
import { Button, IconButton } from "@/components/ui/form/Button";
import { SearchField } from "@/components/ui/form/SearchField";
import { parseSearchQuery, rewriteSearchFilters, toggleSearchFilter } from "@/lib/search/query";
import type { MenuAction } from "@/components/ui/overlay/Menu";
import { OverlayScrollArea } from "@/components/ui/display/OverlayScrollArea";
import {
  matchesPlugin,
  pluginTags,
  togglePluginTag,
  PLUGIN_PAGE_SIZE,
} from "@/lib/plugins/runtime/discovery";
import { supportsManifestVersion } from "@/lib/plugins/activation/compatibility";
import { useMarketplace, boundTo, newerVersion } from "@/store/plugins/marketplace";
import { toast } from "@/store/ui/toasts";
import { PluginError } from "../views/components/PluginError";
import { usePlugins } from "@/store/plugins";
import { usePanelViewController, usePanelViewState } from "@/lib/panels/state/viewState";
import { usePanelLeaseAction } from "@/lib/panels/state/interaction";
import { presentError } from "@/lib/api/errors";
import { pluginListSource } from "../panel/source";
import { executePluginListCommand } from "../panel/actions";
import {
  validBrowserState,
  pluginListKey,
  type PluginBrowserData,
  type PluginBrowserState,
  type PluginListCommand,
} from "../panel/model";
import { PanelHeader } from "@/components/layout/panels/WorkbenchPanel";
import { pluginActionVariants } from "./pluginActionVariants";

export function PluginsSection({ sidebar = false }: { sidebar?: boolean }) {
  const { t } = useTranslation();
  const controller = usePanelViewController();
  const market = useMarketplace(
    useShallow((s) => ({
      query: s.query,
      tag: s.tag,
      page: s.page,
      scope: s.scope,
      statusFilter: s.statusFilter,
      setQuery: s.setQuery,
      setTag: s.setTag,
      setPage: s.setPage,
      setScope: s.setScope,
      setStatusFilter: s.setStatusFilter,
    })),
  );
  const [restored] = useState(() => controller?.read("plugins.browser", validBrowserState));
  useLayoutEffect(() => {
    if (restored)
      useMarketplace.setState({ ...restored, statusFilter: restored.statusFilter ?? "all" });
  }, [restored]);
  useLayoutEffect(
    () =>
      controller?.register("plugins.browser", () => {
        const { query, tag, page, scope, statusFilter } = useMarketplace.getState();
        return { query, tag, page, scope, statusFilter };
      }),
    [controller],
  );
  useLayoutEffect(
    () => controller?.changed(),
    [controller, market.query, market.tag, market.page, market.scope, market.statusFilter],
  );
  const data = useSyncExternalStore(pluginListSource.subscribe, pluginListSource.snapshot);
  useEffect(() => {
    void useMarketplace.getState().load();
    void usePlugins.getState().load();
  }, []);
  const run = (command: PluginListCommand) => {
    void executePluginListCommand(command)
      .then(() => {
        if (command.operation === "refresh") toast(t("market.refreshComplete"), "success");
      })
      .catch((e) => toast(presentError(e), "error"));
  };
  return (
    <PluginsBrowser
      sidebar={sidebar}
      data={data}
      state={market}
      setQuery={market.setQuery}
      setTag={market.setTag}
      setPage={market.setPage}
      setScope={market.setScope}
      setStatusFilter={market.setStatusFilter}
      run={run}
    />
  );
}
export function WindowPluginsSection({ data }: { data: PluginBrowserData }) {
  const { t } = useTranslation();
  const [state, setState] = usePanelViewState<PluginBrowserState>(
    "plugins.browser",
    { query: "", tag: "", page: 0, scope: "market", statusFilter: "all" },
    validBrowserState,
  );
  const action = usePanelLeaseAction();
  const run = (command: PluginListCommand) => {
    const result = action({ kind: "plugins", command });
    if (!result) {
      toast(presentError(new Error("panel.window.staleOwner")), "error");
      return;
    }
    void result
      .then(() => {
        if (command.operation === "refresh") toast(t("market.refreshComplete"), "success");
      })
      .catch((e) => toast(presentError(e), "error"));
  };
  return (
    <PluginsBrowser
      sidebar
      data={data}
      state={state}
      setQuery={(query) => setState((s) => ({ ...s, query, page: 0 }))}
      setTag={(tag) => setState((s) => ({ ...s, tag, page: 0 }))}
      setPage={(page) => setState((s) => ({ ...s, page }))}
      setScope={(scope) => setState((s) => ({ ...s, scope, page: 0 }))}
      setStatusFilter={(statusFilter) => setState((s) => ({ ...s, statusFilter, page: 0 }))}
      run={run}
    />
  );
}
export function PluginsBrowser({
  sidebar = false,
  data,
  state,
  setQuery,
  setTag,
  setPage,
  setScope,
  setStatusFilter,
  run,
}: {
  sidebar?: boolean;
  data: PluginBrowserData;
  state: PluginBrowserState;
  setQuery: (v: string) => void;
  setTag: (v: string) => void;
  setPage: (v: number) => void;
  setScope: (v: PluginBrowserState["scope"]) => void;
  setStatusFilter: (v: NonNullable<PluginBrowserState["statusFilter"]>) => void;
  run: (command: PluginListCommand) => void;
}) {
  const { t, i18n } = useTranslation();
  const {
    config,
    catalogues,
    errors,
    loading,
    ready,
    configError,
    configLoading,
    items,
    busyIds,
    tasks,
    active,
  } = data;
  const { query, tag, page, scope, statusFilter = "all" } = state;
  const id = useId();
  const target = (origin: string, id: string) => data.targets[pluginListKey(origin, id)]!;
  const sources = config.sources.filter((s) => s.enabled);
  const entries = sources.flatMap((source) =>
    (catalogues[source.id]?.entries ?? []).map((entry) => ({ entry, source })),
  );
  const updates = entries.filter(({ entry, source }) =>
    items.some(
      (p) => p.id === entry.id && boundTo(p, source) && newerVersion(entry.version, p.version),
    ),
  );
  const search = query.trim();
  const parsed = parseSearchQuery(query, PLUGIN_SEARCH_FIELDS);
  const queryStatus = parsed.filters.find((filter) => filter.key === "status")?.values[0];
  const activeStatus =
    queryStatus === "enabled" || queryStatus === "disabled" ? queryStatus : statusFilter;
  const contentQuery = {
    ...parsed,
    filters: parsed.filters.filter((filter) => filter.key !== "status"),
  };
  const matches = (p: Parameters<typeof matchesPlugin>[0]) => matchesPlugin(p, contentQuery, tag);
  const matchesStatus = (plugin: { enabled?: boolean }) =>
    activeStatus === "all" ||
    (activeStatus === "enabled" ? plugin.enabled !== false : plugin.enabled === false);
  const changeQuery = (next: string) => {
    setQuery(next);
    const nextStatus = parseSearchQuery(next, PLUGIN_SEARCH_FIELDS).filters.find(
      (f) => f.key === "status",
    )?.values[0];
    setStatusFilter(nextStatus === "enabled" || nextStatus === "disabled" ? nextStatus : "all");
  };
  const chooseStatus = (next: "all" | "enabled" | "disabled") => {
    const withoutStatus = rewriteSearchFilters(query, ["status"], () => null);
    const nextQuery =
      next === "all" ? withoutStatus : toggleSearchFilter(withoutStatus, "status", next, true);
    changeQuery(nextQuery);
  };
  const installedItems = items.filter((plugin) => matches(plugin) && matchesStatus(plugin));
  const rows =
    scope === "installed"
      ? installedItems.map((p) => ({
          info: p,
          entry: null,
          source: config.sources.find((s) => boundTo(p, s)) ?? null,
          installed: p,
        }))
      : (scope === "updates" ? updates : entries)
          .filter(
            ({ entry, source }) =>
              matches(entry) &&
              (activeStatus === "all" ||
                items.some(
                  (plugin) =>
                    plugin.id === entry.id && boundTo(plugin, source) && matchesStatus(plugin),
                )),
          )
          .map(({ entry, source }) => ({
            info: entry,
            entry,
            source,
            installed: items.find((p) => p.id === entry.id),
          }));
  const pageCount = Math.max(1, Math.ceil(rows.length / PLUGIN_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleRows = rows.slice(
    currentPage * PLUGIN_PAGE_SIZE,
    (currentPage + 1) * PLUGIN_PAGE_SIZE,
  );
  useEffect(() => {
    if (page !== currentPage) setPage(currentPage);
  }, [page, currentPage, setPage]);
  useEffect(() => {
    document.getElementById(`${id}-list`)?.scrollTo?.({ top: 0 });
  }, [currentPage, query, tag, scope, activeStatus, id]);
  const tabs = [
    { key: "market", label: t("plugins.marketplace"), count: null },
    { key: "installed", label: t("plugins.installedTab"), count: items.length },
    { key: "updates", label: t("market.updates"), count: updates.length },
  ] as const;
  return (
    <section
      className={sidebar ? "plugins-sidebar" : "plugins-browser"}
      aria-label={t("settings.plugins")}
    >
      <PanelHeader view="plugins">
        <IconButton
          label={t("plugins.installTitle")}
          size="sm"
          onClick={() => run({ operation: "localInstall" })}
        >
          <Plus size={14} />
        </IconButton>
        <IconButton
          label={t("market.refresh")}
          size="sm"
          disabled={configLoading || loading.length > 0}
          onClick={() => {
            run({ operation: "refresh" });
          }}
        >
          <RefreshCw
            size={13}
            className={configLoading || loading.length > 0 ? "is-spinning" : undefined}
            aria-hidden="true"
          />
        </IconButton>
        <IconButton
          label={t("market.manageSources")}
          size="sm"
          onClick={() => run({ operation: "settings" })}
        >
          <Settings2 size={14} />
        </IconButton>
      </PanelHeader>
      <div className="sidebar__search">
        <SearchField
          aria-label={t("plugins.search")}
          data-panel-focus="plugins.search"
          fields={PLUGIN_SEARCH_FIELDS}
          placeholder={t("market.queryHint")}
          value={query}
          onChange={changeQuery}
          filterActive={activeStatus !== "all"}
          filterExtraItems={[
            ...(
              [
                ["all", t("plugins.filterAll")],
                ["enabled", t("plugins.enabled")],
                ["disabled", t("plugins.disabled")],
              ] as const
            ).map(([value, label], index): MenuAction => ({
              label,
              separatorBefore: index === 0,
              checkable: "radio",
              checked: activeStatus === value,
              onSelect: () => chooseStatus(value),
            })),
          ]}
        />
      </div>
      <div
        className="plugins-sidebar__tabs"
        role="tablist"
        aria-label={t("settings.plugins")}
        onKeyDown={(e) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          const index = tabs.findIndex((tab) => tab.key === scope);
          const next =
            tabs[
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? 2
                  : (index + (e.key === "ArrowLeft" ? 2 : 1)) % 3
            ];
          if (next) {
            setScope(next.key);
            e.currentTarget.querySelector<HTMLButtonElement>(`[data-scope="${next.key}"]`)?.focus();
          }
        }}
      >
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab.key}
            id={`${id}-${tab.key}`}
            data-scope={tab.key}
            role="tab"
            aria-selected={scope === tab.key}
            aria-controls={`${id}-list`}
            tabIndex={scope === tab.key ? 0 : -1}
            onClick={() => setScope(tab.key)}
          >
            {tab.label}
            {tab.count !== null ? <span>{tab.count}</span> : null}
          </button>
        ))}
      </div>
      <OverlayScrollArea
        className="plugins-browser__list"
        data-panel-scroll="plugins.list"
        role="tabpanel"
        id={`${id}-list`}
        aria-labelledby={`${id}-${scope}`}
        aria-busy={configLoading || loading.length > 0}
        onKeyDown={(e) => {
          if (
            !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) ||
            !(e.target as HTMLElement).matches(".extension-row__open")
          )
            return;
          const buttons = [
            ...e.currentTarget.querySelectorAll<HTMLButtonElement>(".extension-row__open"),
          ];
          const at = buttons.indexOf(e.target as HTMLButtonElement);
          e.preventDefault();
          const next =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? buttons.length - 1
                : (at + (e.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
          buttons[next]?.scrollIntoView?.({ block: "nearest" });
        }}
      >
        {configError ? (
          <div className="plugins-sidebar__empty">
            <PluginError message={configError} />
            <Button size="sm" onClick={() => run({ operation: "refresh" })}>
              {t("market.retry")}
            </Button>
          </div>
        ) : null}
        {scope !== "installed"
          ? sources.map((s) =>
              errors[s.id] ? (
                <div className="plugins-browser__notice" key={s.id} role="status">
                  <strong>{s.name}</strong>
                  <p>{t("plugins.marketplaceUnavailable")}</p>
                  <PluginError message={errors[s.id]!} />
                  <Button size="sm" onClick={() => run({ operation: "refresh" })}>
                    {t("market.retry")}
                  </Button>
                </div>
              ) : catalogues[s.id]?.stale ? (
                <p key={s.id} className="plugins-browser__notice">
                  {s.name} ·{" "}
                  {t("market.stale", {
                    time: new Date(catalogues[s.id]!.checkedAt).toLocaleString(
                      i18n.resolvedLanguage,
                    ),
                  })}
                </p>
              ) : null,
            )
          : null}
        {rows.length === 0 && (configLoading || loading.length > 0) ? (
          <p className="plugins-sidebar__empty" role="status">
            {scope === "installed" ? t("common.loading") : t("market.refreshing")}
          </p>
        ) : null}
        {rows.length === 0 && !configLoading && loading.length === 0 && ready && !configError ? (
          <p className="plugins-sidebar__empty">
            {t(
              search || tag || activeStatus !== "all"
                ? "common.noResults"
                : scope === "installed"
                  ? "plugins.empty"
                  : scope === "updates"
                    ? "market.noUpdates"
                    : "plugins.marketplaceEmpty",
            )}
          </p>
        ) : null}
        {visibleRows.map(({ info, entry, source, installed }) => {
          const origin = scope === "installed" ? "local" : (source?.id ?? "local"),
            tabId = `extension:${origin}:${info.id}`;
          const own = !!installed && !!source && boundTo(installed, source);
          const update = !!entry && own && newerVersion(entry.version, installed!.version),
            busy = busyIds.includes(info.id) || !!tasks[info.id];
          const installAction = !!entry && !!source && (!installed || update);
          const toggleAction = !!installed && (scope === "installed" || own);
          const variants = pluginActionVariants({
            installAvailable: installAction && !busy && supportsManifestVersion(entry?.apiVersion),
            toggleAvailable: toggleAction && !busy,
            enabled: installed?.enabled !== false,
          });
          return (
            <article
              className={`extension-row${active === tabId ? " is-active" : ""}`}
              key={`${origin}:${info.id}`}
            >
              <button
                type="button"
                className="extension-row__open"
                aria-current={active === tabId ? "page" : undefined}
                onClick={() => run({ operation: "open", target: target(origin, info.id) })}
                onDoubleClick={() => run({ operation: "keep", target: target(origin, info.id) })}
              >
                {info.runtime === "theme" ? (
                  <Palette size={29} aria-hidden="true" />
                ) : (
                  <Package size={29} aria-hidden="true" />
                )}
                <span className="extension-row__body">
                  <strong title={info.name}>{info.name}</strong>
                  <span className="extension-row__description">{info.description}</span>
                  <small>
                    {info.author?.trim() || t("market.unknownAuthor")} · {info.version}
                  </small>
                  {info.runtime === "theme" ? (
                    <span className="extension-row__kind">{t("plugins.themePack")}</span>
                  ) : null}
                </span>
              </button>
              {pluginTags(info).length ? (
                <div className="extension-row__tags">
                  {pluginTags(info).map((value) => (
                    <button
                      type="button"
                      key={value}
                      aria-label={t("market.filterTag", { tag: value })}
                      aria-pressed={parsed.filters.some(
                        (filter) =>
                          filter.key === "tag" &&
                          !filter.exclude &&
                          filter.values.includes(value.toLocaleLowerCase()),
                      )}
                      onClick={() => {
                        setTag("");
                        setQuery(togglePluginTag(query, value));
                      }}
                    >
                      {value}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="extension-row__footer">
                <span
                  className="extension-row__source"
                  title={source?.url ?? installed?.sourceUrl ?? installed?.path}
                >
                  {source?.name ?? installed?.sourceId ?? t("market.local")}
                </span>
                <div className="extension-row__actions">
                  {tasks[info.id] ? (
                    <Button
                      size="sm"
                      disabled={tasks[info.id]!.cancelling}
                      onClick={() =>
                        run({
                          operation: "cancelInstall",
                          target: target(origin, info.id),
                          taskId: tasks[info.id]!.taskId,
                        })
                      }
                    >
                      {t(tasks[info.id]!.cancelling ? "plugins.node.cancelling" : "market.cancel")}
                    </Button>
                  ) : null}
                  {installAction ? (
                    <Button
                      size="sm"
                      variant={variants.install}
                      disabled={busy || !supportsManifestVersion(entry.apiVersion)}
                      onClick={() => run({ operation: "install", target: target(origin, info.id) })}
                    >
                      {t(update ? "market.update" : "plugins.install")}
                    </Button>
                  ) : null}
                  {toggleAction ? (
                    <Button
                      size="sm"
                      variant={variants.toggle}
                      disabled={busy || !!tasks[info.id]}
                      leading={<Power size={12} />}
                      onClick={() =>
                        run({
                          operation: "setEnabled",
                          target: target(origin, info.id),
                          enabled: installed.enabled === false,
                        })
                      }
                    >
                      {t(installed.enabled === false ? "plugins.enable" : "plugins.disable")}
                    </Button>
                  ) : null}
                  {!installed && !(entry && source) ? (
                    <span className="extension-row__state">{t("market.sourceConflict")}</span>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
      </OverlayScrollArea>
      {rows.length > PLUGIN_PAGE_SIZE ? (
        <nav className="plugins-pagination" aria-label={t("market.pagination")}>
          <IconButton
            label={t("market.previousPage")}
            size="sm"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            <ChevronLeft size={14} />
          </IconButton>
          <span role="status">
            {t("market.pageInfo", { page: currentPage + 1, pages: pageCount, count: rows.length })}
          </span>
          <IconButton
            label={t("market.nextPage")}
            size="sm"
            disabled={currentPage + 1 >= pageCount}
            onClick={() => setPage(currentPage + 1)}
          >
            <ChevronRight size={14} />
          </IconButton>
        </nav>
      ) : null}
      <div className="plugins-browser__foot">
        <Button
          size="sm"
          variant="ghost"
          leading={<FolderOpen size={13} />}
          onClick={() => run({ operation: "openDirectory" })}
        >
          {t("plugins.openFolder")}
        </Button>
      </div>
    </section>
  );
}
