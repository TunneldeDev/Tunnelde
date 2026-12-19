import type { FilePageServices } from "../runtime/filePageServices";

import { useCallback, useEffect, useRef } from "react";

import { presentError } from "@/lib/api/errors";
import type { FsSource, Listing } from "@/lib/api/types";
import { columnAncestors } from "@/lib/files/navigation";

import { parentOf, sameSource } from "@/lib/files/dnd";
import { createPrefetchQueue } from "@/lib/files/prefetch";

import type { createGroupedFileViewSelector } from "@/lib/files/view";
import type { RefObject } from "react";
import { revealDirectory, type PaneId, type PaneModel, type PaneState } from "./model";
export function useSftpListing({
  services,
  viewSelectors,
  panesRef,
  prefetchCollatorRef,
  fs,
  settings,
  visiblePaneIds,
  collator,
  requestedRef,
  requestsRef,
  patch,
  mountedRef,
}: {
  services: FilePageServices;
  viewSelectors: Record<PaneId, ReturnType<typeof createGroupedFileViewSelector>>;
  panesRef: RefObject<Record<PaneId, PaneModel>>;
  prefetchCollatorRef: RefObject<Intl.Collator>;
  fs: FilePageServices["fs"];
  settings: ReturnType<FilePageServices["useModel"]>["settings"];
  visiblePaneIds: PaneId[];
  collator: Intl.Collator;
  requestedRef: RefObject<Record<PaneId, { path: string | null; historyIndex?: number }>>;
  requestsRef: RefObject<Record<PaneId, number>>;
  patch: (id: PaneId, next: Partial<PaneState>) => void;
  mountedRef: RefObject<boolean>;
}) {
  const cache = useRef(new Map<string, Listing>());
  const cacheKey = (source: FsSource, path: string) =>
    JSON.stringify([source.kind === "local" ? null : source.sessionId, path]);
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
  // Explicit tree expansion can join a speculative read, even in the other pane.
  const pending = useRef(new Map<string, Promise<Listing>>());
  const readBranch = useCallback(
    async (source: FsSource, path: string) => {
      const key = cacheKey(source, path);
      const existing = cache.current.get(key) ?? pending.current.get(key);
      if (existing) return existing;
      const request = fs.list(source, path);
      pending.current.set(key, request);
      try {
        return await request;
      } finally {
        if (pending.current.get(key) === request) pending.current.delete(key);
      }
    },
    [fs],
  );
  const invalidate = useCallback(() => {
    preloader.current?.invalidate();
    pending.current.clear();
    cache.current.clear();
  }, []);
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
          prefetchCollatorRef.current,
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
          read: () => readBranch(source, target),
          commit: (child) => remember(source, child),
        })),
      );
    },
    [preloader, remember, viewSelectors, readBranch, services, panesRef, prefetchCollatorRef],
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
    panesRef,
  ]);

  const load = useCallback(
    async (
      id: PaneId,
      path?: string | null,
      override?: FsSource,
      historyIndex?: number,
    ): Promise<Listing | null> => {
      const pane = panesRef.current[id];
      const source = override ?? pane.source;
      const previousListing = pane.state.listing;
      const previousAncestors = pane.state.ancestors;
      const previousPath = previousListing?.path;
      const destination = path ?? null;
      const repeating = pane.state.busy && requestedRef.current[id].path === destination;
      const refreshTree =
        pane.view.filesTreeOpen && previousPath && (previousPath === destination || repeating);
      if (refreshTree) {
        invalidate();
        patch(id, { treeRevision: (pane.state.treeRevision ?? 0) + 1 });
      }
      const targetHistoryIndex =
        historyIndex ?? (repeating ? requestedRef.current[id].historyIndex : undefined);
      requestedRef.current[id] = { path: destination, historyIndex: targetHistoryIndex };
      const version = ++requestsRef.current[id];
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
        const expanding =
          path && pane.view.filesTreeOpen && path !== previousPath && !pane.state.busy
            ? pending.current.get(cacheKey(source, path))
            : undefined;
        const listing = await (expanding ?? fs.list(source, path ?? null));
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
          !mountedRef.current ||
          requestsRef.current[id] !== version ||
          !sameSource(source, panesRef.current[id].source)
        )
          return null;
        remember(source, listing);
        requestedRef.current[id] = { path: listing.path };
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
          ...(!sameDirectory && panesRef.current[id].view.filesTreeOpen
            ? { tree: revealDirectory(current.tree, source, listing.path) }
            : {}),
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
        if (!mountedRef.current || requestsRef.current[id] !== version) return null;
        requestedRef.current[id] = { path: panesRef.current[id].state.listing?.path ?? null };
        patch(id, { busy: false, error: presentError(error) });
        return null;
      } finally {
        release?.();
      }
    },
    [
      cache,
      invalidate,
      patch,
      prefetch,
      preloader,
      remember,
      fs,
      mountedRef,
      panesRef,
      requestedRef,
      requestsRef,
    ],
  );
  return { load, invalidate, readBranch, prefetch, cacheKey };
}
