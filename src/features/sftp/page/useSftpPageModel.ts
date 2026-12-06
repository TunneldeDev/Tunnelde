import type { FilePageServices } from "../filePageServices";
import type { SftpPageProps } from "../SftpPage";

import { useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useColumnReorder } from "@/components/ui/display/useColumnReorder";

import { type TypeSelectState } from "@/lib/files/typeSelect";
import { columnAncestors } from "@/lib/files/navigation";
import { type FilesChanged } from "@/lib/events/domain";
import { presentError } from "@/lib/api/errors";
import type { FileEntry, FsSource, Listing } from "@/lib/api/types";

import { parentOf, sameSource } from "@/lib/files/dnd";
import { LOCAL_SOURCE, sourceKey } from "@/lib/files/fs";
import { createPrefetchQueue } from "@/lib/files/prefetch";
import { createGroupedFileViewSelector, type FileViewPreferences } from "@/lib/files/view";
import { fileViewPreferenceKey } from "@/lib/files/preferences";

import { useContextMenu } from "@/store/contextMenu";

import { useBackgroundGuard } from "@/lib/session/viewState";
import { beginFilePaneDrag } from "@/lib/session/filePaneDrag";
import { usePointerDrag } from "@/lib/session/usePointerDrag";
import {
  EMPTY,
  NO_ENTRIES,
  other,
  PANE_IDS,
  SINGLE_PANE_IDS,
  type PaneId,
  type PaneModel,
  type PaneState,
} from "./model";

export type SftpPageModelProps = SftpPageProps & { services: FilePageServices };

export function useSftpPageModel({
  sessionId,
  single,
  scopeId,
  tabId,
  services,
}: SftpPageModelProps) {
  const { t, i18n } = useTranslation();
  const isSingle = !!single;
  const visiblePaneIds = single ? SINGLE_PANE_IDS : PANE_IDS;
  const { sessions, hosts, clip, settings, highlights, resolveFileIcon } = services.useModel();
  const session = sessions.find((item) => item.id === sessionId) ?? null;
  const {
    fs,
    confirm,
    openConnect,
    openEditor,
    setClip,
    copyText,
    watchCutCompletion,
    fileMenuCommands,
    runFileMenuCommand,
    discoverMountedFileActions,
    revealMountedFile,
    FileBrowserSurface,
    FileRemoteDialog,
  } = services;
  const openMenu = useContextMenu((state) => state.open);
  const sameFilesystem = useCallback(
    (left: FsSource, right: FsSource) => services.sameFilesystem(left, right),
    [services],
  );
  const [preferenceCache] = useState(() => new Map<string, FileViewPreferences>());
  const preferenceKey = useCallback(
    (id: PaneId, source: FsSource) => {
      const currentSessions = services.getState().sessions;
      const ownerFor = (remoteId: string) => {
        const hostId = currentSessions.find((item) => item.id === remoteId)?.hostId;
        return hostId ? `host:${hostId}` : `session:${remoteId}`;
      };
      const windowLabel = services.windowLabel();
      return fileViewPreferenceKey(
        windowLabel,
        scopeId ?? ownerFor(sessionId),
        id,
        source.kind === "local" ? "local" : ownerFor(source.sessionId),
      );
    },
    [sessionId, scopeId, services],
  );
  const preferencesFor = useCallback(
    (id: PaneId, source: FsSource) => {
      const key = preferenceKey(id, source);
      let value = preferenceCache.get(key);
      if (!value) {
        const defaults = services.getState().settings;
        value = services.readPreferences(key, {
          filesShowHidden: defaults.filesShowHidden,
          filesFoldersFirst: defaults.filesFoldersFirst,
          filesSortBy: defaults.filesSortBy,
          filesSortDirection: defaults.filesSortDirection,
        });
        preferenceCache.set(key, value);
      }
      return value;
    },
    [preferenceKey, preferenceCache, services],
  );
  const locale = i18n.resolvedLanguage ?? "en-US";
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium" }),
    [locale],
  );
  const collator = useMemo(
    () => new Intl.Collator(locale, { numeric: true, sensitivity: "base" }),
    [locale],
  );
  const prefetchCollator = useRef(collator);
  useEffect(() => {
    prefetchCollator.current = collator;
  }, [collator]);
  const viewSelectors = useMemo(
    () => ({ a: createGroupedFileViewSelector(), b: createGroupedFileViewSelector() }),
    [],
  );

  const checkpointKey = `files:${scopeId ?? sessionId}`;
  const initialSinglePath = useRef(single?.path);
  const [panes, setPanes] = services.useViewState<Record<PaneId, PaneModel>>(checkpointKey, () => ({
    a: {
      source: single?.source ?? LOCAL_SOURCE,
      state: EMPTY,
      view: single?.view ?? preferencesFor("a", single?.source ?? LOCAL_SOURCE),
    },
    b: {
      source: { kind: "remote", sessionId },
      state: EMPTY,
      view: preferencesFor("b", { kind: "remote", sessionId }),
    },
  }));
  const [initialized, setInitialized] = useState(false);
  const [active, setActive] = services.useViewState<PaneId>(`${checkpointKey}:active`, "a");
  useLayoutEffect(() => {
    services.rendered?.(
      initialized &&
        visiblePaneIds.every(
          (id) => !panes[id].state.busy && !!(panes[id].state.listing || panes[id].state.error),
        ),
    );
  }, [services, panes, visiblePaneIds, initialized]);
  const sourceA = panes.a.source;
  const sourceB = panes.b.source;
  useEffect(() => {
    if (!tabId) return;
    const candidates = single
      ? [sourceA]
      : active === "a"
        ? [sourceA, sourceB]
        : [sourceB, sourceA];
    const remote = candidates.find((source) => source.kind === "remote");
    services.workspace.setFileSession(
      tabId,
      remote?.kind === "remote" ? remote.sessionId : null,
      (single ? [sourceA] : [sourceA, sourceB]).flatMap((source) =>
        source.kind === "remote" ? [source.sessionId] : [],
      ),
    );
  }, [tabId, single, active, sourceA, sourceB, services.workspace]);
  useBackgroundGuard(panes.a.state.busy || panes.b.state.busy);
  const [remotePane, setRemotePane] = useState<PaneId | null>(null);
  const [dropTarget, setDropTarget] = useState<{ pane: PaneId; path: string } | null>(null);
  const instanceId = useId();
  useEffect(() => {
    services.searchRoots.publish(
      instanceId,
      [active, other(active)].flatMap((id) => {
        const pane = panes[id];
        return pane.state.listing
          ? [
              {
                id: `${instanceId}:${id}`,
                tabId: tabId ?? `sftp:${sessionId}`,
                path: pane.state.listing.path,
                sessionId: pane.source.kind === "remote" ? pane.source.sessionId : null,
              },
            ]
          : [];
      }),
    );
  }, [instanceId, active, panes, sessionId, tabId, services.searchRoots]);
  useEffect(
    () => () => services.searchRoots.remove(instanceId),
    [instanceId, services.searchRoots],
  );
  const pageRef = useRef<HTMLDivElement>(null);
  const nativeDrop = useRef<(paths: string[], x: number, y: number) => void>(() => undefined);
  const panesRef = useRef(panes);
  const bodies = useRef<Record<PaneId, HTMLDivElement | null>>({ a: null, b: null });
  const columnScroll = useRef(new Map<string, number>());
  const requests = useRef({ a: 0, b: 0 });
  // A refresh must follow an in-flight navigation, whose listing can still show the old path.
  const requested = useRef<Record<PaneId, { path: string | null; historyIndex?: number }>>({
    a: { path: null },
    b: { path: null },
  });
  const mounted = useRef(true);
  const mutations = useRef(new Set<PaneId>());
  const typeSelectState = useRef<Partial<Record<PaneId, TypeSelectState>>>({});
  const beginColumnResize = usePointerDrag();
  const columnReorder = useColumnReorder();

  const rememberColumnScroll = (id: PaneId, path: string, top: number) => {
    const key = `${id}:${sourceKey(panesRef.current[id].source)}:${path}`;
    columnScroll.current.delete(key);
    columnScroll.current.set(key, top);
    if (columnScroll.current.size > 128)
      columnScroll.current.delete(columnScroll.current.keys().next().value!);
  };

  useEffect(() => {
    for (const id of visiblePaneIds) {
      const body = bodies.current[id];
      const columns = body?.closest<HTMLElement>(".sftp-miller");
      if (!columns) continue;
      columns.scrollLeft = columns.scrollWidth;
      for (const list of columns.querySelectorAll<HTMLElement>("[data-column-path]")) {
        list.scrollTop =
          columnScroll.current.get(
            `${id}:${sourceKey(panesRef.current[id].source)}:${list.dataset.columnPath}`,
          ) ?? 0;
      }
    }
  }, [
    panes.a.state.listing?.path,
    panes.b.state.listing?.path,
    panes.a.view.filesLayout,
    panes.b.view.filesLayout,
    visiblePaneIds,
  ]);

  useEffect(() => {
    mounted.current = true;
    const versions = requests.current;
    return () => {
      mounted.current = false;
      versions.a++;
      versions.b++;
    };
  }, []);

  const patch = useCallback(
    (id: PaneId, next: Partial<PaneState>) => {
      if (!mounted.current) return;
      const current = panesRef.current;
      const updated = {
        ...current,
        [id]: { ...current[id], state: { ...current[id].state, ...next } },
      };
      panesRef.current = updated;
      setPanes(updated);
    },
    [setPanes],
  );

  const reveal = useCallback((id: PaneId, path?: string, editing = false) => {
    requestAnimationFrame(() => {
      const body = bodies.current[id];
      const wanted = path ?? (editing ? null : panesRef.current[id].state.cursor);
      const row = Array.from(body?.querySelectorAll<HTMLElement>(".sftp-row") ?? []).find(
        (element) =>
          wanted ? element.dataset.path === wanted : element.classList.contains("is-creating"),
      );
      if (row && typeof row.scrollIntoView === "function") {
        row.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      if (editing) row?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    });
  }, []);

  const cache = useRef(new Map<string, Listing>());
  const cacheKey = (source: FsSource, path: string) =>
    `${source.kind === "local" ? "local" : `remote:${source.sessionId}`}|${path}`;
  const remember = useCallback((source: FsSource, listing: Listing) => {
    cache.current.set(cacheKey(source, listing.path), listing);
    if (cache.current.size > 64) {
      const oldest = cache.current.keys().next().value;
      if (oldest) {
        cache.current.delete(oldest);
      }
    }
  }, []);

  const preloader = useRef<ReturnType<typeof createPrefetchQueue<Listing>> | null>(null);
  useEffect(() => {
    const queue = createPrefetchQueue<Listing>({
      enabled: () => {
        const settings = services.getState().settings;
        return settings.preloadDirs && !settings.lightweightMode;
      },
      cached: (key) => cache.current.has(key),
    });
    preloader.current = queue;
    return () => {
      queue.invalidate();
      preloader.current = null;
    };
  }, [services]);

  // Warm the parent and the first few child folders so moving around feels instant.
  const prefetch = useCallback(
    (id: PaneId, source: FsSource, listing: Listing) => {
      if (
        !services.getState().settings.preloadDirs ||
        services.getState().settings.lightweightMode
      ) {
        return;
      }
      const preferences = services.getState().settings;
      const count = preferences.preloadCount;
      const targets = [
        parentOf(listing.path),
        ...viewSelectors[id](
          listing.entries,
          panesRef.current[id].view,
          prefetchCollator.current,
          panesRef.current[id].state.revealedPaths,
          { query: panesRef.current[id].state.filter, kind: panesRef.current[id].state.filterKind },
          panesRef.current[id].state.collapsedGroups,
        )
          .entries.filter((entry) => entry.isDir)
          .slice(0, count)
          .map((entry) => entry.path),
      ];
      preloader.current?.replace(
        id,
        [...new Set(targets)].map((target) => ({
          key: cacheKey(source, target),
          read: () => fs.list(source, target),
          commit: (child) => remember(source, child),
        })),
      );
    },
    [preloader, remember, viewSelectors, fs, services],
  );

  useEffect(() => {
    if (!settings.preloadDirs || settings.lightweightMode) {
      preloader.current?.invalidate();
      return;
    }
    for (const id of visiblePaneIds) {
      const pane = panesRef.current[id];
      if (pane.state.listing && !pane.state.busy) prefetch(id, pane.source, pane.state.listing);
    }
  }, [
    settings.preloadDirs,
    settings.preloadCount,
    settings.lightweightMode,
    collator,
    prefetch,
    preloader,
    visiblePaneIds,
  ]);

  const load = useCallback(
    async (
      id: PaneId,
      path?: string | null,
      override?: FsSource,
      historyIndex?: number,
    ): Promise<Listing | null> => {
      const source = override ?? panesRef.current[id].source;
      const previousListing = panesRef.current[id].state.listing;
      const previousAncestors = panesRef.current[id].state.ancestors;
      const previousPath = panesRef.current[id].state.listing?.path;
      const destination = path ?? null;
      const targetHistoryIndex =
        historyIndex ??
        (panesRef.current[id].state.busy && requested.current[id].path === destination
          ? requested.current[id].historyIndex
          : undefined);
      requested.current[id] = { path: destination, historyIndex: targetHistoryIndex };
      const version = ++requests.current[id];
      const release = preloader.current?.foreground(id, path ? cacheKey(source, path) : undefined);
      const cached = path ? cache.current.get(cacheKey(source, path)) : undefined;
      if (cached) {
        patch(id, {
          listing: cached,
          ancestors: columnAncestors(previousAncestors, previousListing, cached),
          error: null,
          busy: true,
          ...(previousPath !== cached.path ? { draft: null } : {}),
        });
      } else {
        patch(id, { busy: true, error: null });
      }
      try {
        const listing = await fs.list(source, path ?? null);
        const ancestors = columnAncestors(previousAncestors, previousListing, listing);
        // Refresh visible parent columns after mutations or an explicit refresh.
        if (
          panesRef.current[id].view.filesLayout === "columns" &&
          previousPath === listing.path &&
          ancestors.length
        ) {
          const refreshed = await Promise.allSettled(
            ancestors.map((item) => fs.list(source, item.path)),
          );
          refreshed.forEach((result, index) => {
            if (result.status === "fulfilled") ancestors[index] = result.value;
          });
        }
        if (
          !mounted.current ||
          requests.current[id] !== version ||
          !sameSource(source, panesRef.current[id].source)
        )
          return null;
        remember(source, listing);
        requested.current[id] = { path: listing.path };
        const current = panesRef.current[id].state;
        const history =
          targetHistoryIndex !== undefined
            ? current.history
            : current.history[current.historyIndex] === listing.path
              ? current.history
              : [...current.history.slice(0, current.historyIndex + 1), listing.path];
        // Reconcile against current state, including changes made during an asynchronous refresh.
        // A navigation starts a new selection; a refresh must not collapse a multi-selection.
        const sameDirectory = previousPath === listing.path;
        const available = new Set(listing.entries.map((entry) => entry.path));
        const selectedPaths = sameDirectory
          ? current.selectedPaths.filter((path) => available.has(path))
          : [];
        const cursor =
          sameDirectory && current.cursor && available.has(current.cursor)
            ? current.cursor
            : (selectedPaths.at(-1) ?? null);
        const anchor =
          sameDirectory && current.anchor && available.has(current.anchor)
            ? current.anchor
            : (selectedPaths[0] ?? null);
        patch(id, {
          listing,
          ancestors,
          selectedPaths,
          anchor,
          cursor,
          history,
          historyIndex: targetHistoryIndex ?? history.length - 1,
          busy: false,
          draft: sameDirectory ? current.draft : null,
          renaming:
            sameDirectory && current.renaming && available.has(current.renaming.path)
              ? current.renaming
              : null,
          revealedPaths: previousPath === listing.path ? current.revealedPaths : [],
          ...(previousPath !== listing.path
            ? { filter: "", filterKind: "all" as const, collapsedGroups: [] }
            : {}),
        });
        prefetch(id, source, listing);
        return listing;
      } catch (error) {
        if (!mounted.current || requests.current[id] !== version) return null;
        requested.current[id] = { path: panesRef.current[id].state.listing?.path ?? null };
        patch(id, { busy: false, error: presentError(error) });
        return null;
      } finally {
        release?.();
      }
    },
    [cache, patch, prefetch, preloader, remember, fs],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setInitialized(true);
      const first = panesRef.current.a.state;
      void load("a", first.listing?.path ?? initialSinglePath.current);
      if (!isSingle) {
        const second = panesRef.current.b.state;
        void load("b", second.listing?.path);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load, isSingle]);

  useEffect(() => {
    if (!single || !tabId || !panes.a.state.listing) return;
    const saved = services.getState().tabs.find((tab) => tab.id === tabId)?.filePane;
    const path = panes.a.state.listing.path;
    const source = panes.a.source;
    const remote =
      source.kind === "remote" ? sessions.find((item) => item.id === source.sessionId) : null;
    // A disappearing session must not erase the identity needed to reconnect.
    if (source.kind === "remote" && !remote) return;
    if (
      !saved ||
      (saved.source.kind === source.kind &&
        (source.kind === "local" ||
          (saved.source.kind === "remote" && saved.source.sessionId === source.sessionId)) &&
        saved.path === path &&
        (source.kind === "local" ||
          (saved.remoteIdentity?.hostId === remote?.hostId &&
            saved.remoteIdentity?.address === remote?.address)))
    )
      return;
    services.workspace.retainFilePane(
      tabId,
      {
        ...saved,
        source,
        path,
        ownerSessionId: sessionId,
        remoteIdentity: remote ? { hostId: remote.hostId, address: remote.address } : undefined,
      },
      remote?.title ?? t("sftp.thisComputer"),
    );
  }, [single, tabId, panes.a.source, panes.a.state.listing, sessionId, sessions, t, services]);

  useEffect(() => {
    const affected = new Set<PaneId>();
    let timer: number | undefined;
    const onChanged = ({ source, origin }: FilesChanged) => {
      if (origin === instanceId) return;
      for (const id of visiblePaneIds) {
        if (sameFilesystem(source, panesRef.current[id].source)) affected.add(id);
      }
      if (!affected.size || timer !== undefined) return;
      // Coalesce a batch's completion events into one read per visible pane.
      timer = window.setTimeout(() => {
        timer = undefined;
        preloader.current?.invalidate();
        cache.current.clear();
        for (const id of affected) void load(id, requested.current[id].path);
        affected.clear();
      }, 50);
    };
    const lifetime = new AbortController();
    void services.events.onFiles(onChanged, lifetime.signal);
    return () => {
      lifetime.abort();
      window.clearTimeout(timer);
    };
  }, [cache, instanceId, load, preloader, visiblePaneIds, sameFilesystem, services.events]);

  // Keep a detached remote panel available for reconnecting after its session ends.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const alive = new Set(sessions.map((item) => item.id));
      const stale = visiblePaneIds.filter((id) => {
        const source = panesRef.current[id].source;
        return source.kind === "remote" && !alive.has(source.sessionId);
      });
      if (stale.length === 0) {
        return;
      }
      if (single && tabId && stale.includes("a")) {
        const saved = services.getState().tabs.find((tab) => tab.id === tabId);
        if (saved?.filePane?.remoteIdentity) {
          services.workspace.retainFilePane(
            tabId,
            { ...saved.filePane, offline: true },
            saved.title,
          );
          return;
        }
      }
      const next = { ...panesRef.current };
      for (const id of stale)
        next[id] = { source: LOCAL_SOURCE, state: EMPTY, view: preferencesFor(id, LOCAL_SOURCE) };
      panesRef.current = next;
      setPanes(next);
      if (single && tabId && stale.includes("a")) {
        services.workspace.renameTab(tabId, t("sftp.thisComputer"));
      }
      for (const id of stale) {
        void load(id, null, LOCAL_SOURCE);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [sessions, load, preferencesFor, visiblePaneIds, setPanes, single, tabId, t, services]);

  // Keep sessions with different connection identities separate if a saved host was edited.
  const canonicalSessions = useMemo(() => {
    const seen = new Set<string>();
    return sessions.filter((item) => {
      if (item.purpose === "forwarding") return false;
      const identity = JSON.stringify([item.hostId, item.address]);
      if (seen.has(identity)) {
        return false;
      }
      seen.add(identity);
      return true;
    });
  }, [sessions]);

  const sourceOptions = useMemo(
    () => [
      { value: "local", label: t("sftp.thisComputer") },
      ...canonicalSessions.map((item) => ({
        value: `remote:${item.id}`,
        label: canonicalSessions.some((other) => other.id !== item.id && other.title === item.title)
          ? `${item.title} (${item.address})`
          : item.title,
      })),
    ],
    [canonicalSessions, t],
  );

  const keyForSource = (source: FsSource): string => {
    if (source.kind === "local") {
      return "local";
    }
    const owner = sessions.find((item) => item.id === source.sessionId);
    const canonical = canonicalSessions.find(
      (item) => item.hostId === owner?.hostId && item.address === owner.address,
    );
    return `remote:${canonical?.id ?? source.sessionId}`;
  };

  const host = hosts.find((entry) => entry.id === session?.hostId) ?? null;

  const renderedEntries = useMemo(
    () => ({
      a: viewSelectors.a(
        panes.a.state.listing?.entries ?? NO_ENTRIES,
        panes.a.view,
        collator,
        panes.a.state.revealedPaths,
        { query: panes.a.state.filter, kind: panes.a.state.filterKind },
        panes.a.state.collapsedGroups,
      ),
      b: viewSelectors.b(
        panes.b.state.listing?.entries ?? NO_ENTRIES,
        panes.b.view,
        collator,
        panes.b.state.revealedPaths,
        { query: panes.b.state.filter, kind: panes.b.state.filterKind },
        panes.b.state.collapsedGroups,
      ),
    }),
    [panes, collator, viewSelectors],
  );

  const visibleEntries = (id: PaneId): FileEntry[] => {
    const state = panesRef.current[id].state;
    return viewSelectors[id](
      state.listing?.entries ?? NO_ENTRIES,
      panesRef.current[id].view,
      collator,
      state.revealedPaths,
      { query: state.filter, kind: state.filterKind },
      state.collapsedGroups,
    ).entries;
  };

  const updateView = useCallback(
    (id: PaneId, change: Partial<FileViewPreferences>, stateChange: Partial<PaneState> = {}) => {
      const current = panesRef.current[id];
      const view = { ...current.view, ...change };
      const state = { ...current.state, revealedPaths: [], ...stateChange };
      const entries = viewSelectors[id](
        state.listing?.entries ?? NO_ENTRIES,
        view,
        collator,
        state.revealedPaths,
        { query: state.filter, kind: state.filterKind },
        state.collapsedGroups,
      ).entries;
      const visible = new Set(entries.map((entry) => entry.path));
      const next = {
        ...panesRef.current,
        [id]: {
          ...current,
          view,
          state: {
            ...state,
            selectedPaths: state.selectedPaths.filter((path) => visible.has(path)),
            cursor: state.cursor && visible.has(state.cursor) ? state.cursor : null,
            anchor: state.anchor && visible.has(state.anchor) ? state.anchor : null,
          },
        },
      };
      panesRef.current = next;
      setPanes(next);
      if (state.listing && !state.busy) prefetch(id, current.source, state.listing);
      if (Object.keys(change).length) {
        const key = preferenceKey(id, current.source);
        preferenceCache.set(key, view);
        services.writePreferences(key, view);
      }
    },
    [collator, viewSelectors, prefetch, preferenceKey, preferenceCache, setPanes, services],
  );
  return {
    active,
    beginColumnResize,
    beginFilePaneDrag,
    bodies,
    cache,
    cacheKey,
    canonicalSessions,
    checkpointKey,
    clip,
    collator,
    columnReorder,
    columnScroll,
    confirm,
    copyText,
    dateFormatter,
    discoverMountedFileActions,
    dropTarget,
    fileMenuCommands,
    FileBrowserSurface,
    FileRemoteDialog,
    fs,
    highlights,
    host,
    hosts,
    i18n,
    initialSinglePath,
    initialized,
    instanceId,
    isSingle,
    keyForSource,
    load,
    locale,
    mounted,
    mutations,
    nativeDropRef: nativeDrop,
    openConnect,
    openEditor,
    openMenu,
    pageRef,
    panes,
    panesRef,
    patch,
    prefetch,
    prefetchCollator,
    preloader,
    preferenceCache,
    preferenceKey,
    preferencesFor,
    remember,
    rememberColumnScroll,
    remotePane,
    renderedEntries,
    requests,
    requested,
    resolveFileIcon,
    reveal,
    revealMountedFile,
    runFileMenuCommand,
    sameFilesystem,
    scopeId,
    services,
    session,
    sessionId,
    sessions,
    setActive,
    setClip,
    setDropTarget,
    setInitialized,
    setPanes,
    setRemotePane,
    settings,
    single,
    sourceA,
    sourceB,
    sourceOptions,
    t,
    tabId,
    typeSelectStateRef: typeSelectState,
    updateView,
    viewSelectors,
    visibleEntries,
    visiblePaneIds,
    watchCutCompletion,
  };
}
