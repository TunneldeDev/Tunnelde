import type { FileEntry } from "@/lib/api/types";
import { typeSelect } from "@/lib/files/typeSelect";
import { pathForNavigation } from "@/lib/files/navigation";
import type { useSftpPageModel } from "./useSftpPageModel";
import { revealDirectory, type PaneId } from "./model";

export function useSftpPageSelection(model: ReturnType<typeof useSftpPageModel>) {
  const {
    bodies,
    cacheKey,
    load,
    locale,
    pageRef,
    panesRef,
    patch,
    requested,
    requests,
    reveal,
    services,
    tabId,
    typeSelectStateRef,
    visibleEntries,
  } = model;

  const focusFilter = (id: PaneId) => {
    patch(id, { filterOpen: true });
    requestAnimationFrame(() => {
      const input = pageRef.current?.querySelector<HTMLInputElement>(
        `[data-pane="${id}"] .sftp-pane__filter input`,
      );
      input?.focus();
      input?.select();
    });
  };

  const selectedEntries = (id: PaneId): FileEntry[] => {
    const state = panesRef.current[id].state;
    const chosen = new Set(state.selectedPaths);
    return visibleEntries(id).filter((entry) => chosen.has(entry.path));
  };

  const primaryEntry = (id: PaneId): FileEntry | null => {
    const state = panesRef.current[id].state;
    const path = state.cursor ?? state.selectedPaths[state.selectedPaths.length - 1];
    return visibleEntries(id).find((entry) => entry.path === path) ?? null;
  };

  const previewBrowser = (id: PaneId) => ({
    id: `${tabId ?? "files"}:${id}`,
    paths: visibleEntries(id)
      .filter((entry) => !entry.isDir)
      .map((entry) => entry.path),
  });

  const selectEntry = (id: PaneId, entry: FileEntry, mode: "single" | "toggle" | "range") => {
    const state = panesRef.current[id].state;
    const entries = visibleEntries(id);
    let next: string[];
    if (mode === "range" && state.anchor) {
      const start = entries.findIndex((item) => item.path === state.anchor);
      const end = entries.findIndex((item) => item.path === entry.path);
      next =
        start >= 0 && end >= 0
          ? entries.slice(Math.min(start, end), Math.max(start, end) + 1).map((item) => item.path)
          : [entry.path];
    } else if (mode === "toggle") {
      const visibleSelection = selectedEntries(id).map((item) => item.path);
      next = visibleSelection.includes(entry.path)
        ? visibleSelection.filter((path) => path !== entry.path)
        : [...visibleSelection, entry.path];
    } else {
      next = [entry.path];
    }
    patch(id, {
      selectedPaths: next,
      cursor: entry.path,
      anchor: mode === "range" ? state.anchor : entry.path,
    });
    if (!entry.isDir && mode === "single")
      services.preview(entry.path, panesRef.current[id].source, previewBrowser(id), true);
    bodies.current[id]?.focus({ preventScroll: true });
    reveal(id);
  };

  const selectAt = (id: PaneId, index: number, extend = false) => {
    const entries = visibleEntries(id);
    const entry = entries[index];
    if (!entry) {
      return;
    }
    selectEntry(id, entry, extend ? "range" : "single");
  };

  const selectByText = (id: PaneId, text: string, at: number) => {
    const { source, state } = panesRef.current[id];
    if (state.busy || state.creating || state.renaming || !state.listing) return;
    const entries = visibleEntries(id);
    const scope = cacheKey(source, state.listing.path);
    const result = typeSelect(
      entries,
      text,
      state.cursor,
      typeSelectStateRef.current[id],
      scope,
      at,
      locale,
    );
    typeSelectStateRef.current[id] = result.state;
    const entry = entries.find((entry) => entry.path === result.path);
    if (entry) selectEntry(id, entry, "single");
  };

  const navigate = (id: PaneId, path: string) => {
    const destination = pathForNavigation(path, panesRef.current[id].source);
    patch(id, {
      creating: null,
      renaming: null,
      revealedPaths: [],
      filter: "",
      filterKind: "all",
      collapsedGroups: [],
    });
    void load(id, destination);
  };

  const activateColumn = (id: PaneId, index: number) => {
    const state = panesRef.current[id].state;
    const listing = state.ancestors[index];
    if (!listing || state.busy) return;
    // A column becomes the operation target before selection, menus or shortcuts run.
    requests.current[id]++;
    requested.current[id] = { path: listing.path };
    const history =
      state.history[state.historyIndex] === listing.path
        ? state.history
        : [...state.history.slice(0, state.historyIndex + 1), listing.path];
    patch(id, {
      listing,
      tree: panesRef.current[id].view.filesTreeOpen
        ? revealDirectory(state.tree, panesRef.current[id].source, listing.path)
        : undefined,
      ancestors: state.ancestors.slice(0, index),
      selectedPaths: [],
      cursor: null,
      anchor: null,
      creating: null,
      renaming: null,
      error: null,
      draft: null,
      revealedPaths: [],
      filter: "",
      filterKind: "all",
      collapsedGroups: [],
      history,
      historyIndex: history.length - 1,
    });
    requestAnimationFrame(() => bodies.current[id]?.focus({ preventScroll: true }));
  };

  const travel = (id: PaneId, delta: number) => {
    const state = panesRef.current[id].state;
    const index = state.historyIndex + delta;
    const path = state.history[index];
    if (path) {
      patch(id, {
        creating: null,
        renaming: null,
        revealedPaths: [],
        filter: "",
        filterKind: "all",
        collapsedGroups: [],
      });
      void load(id, path, undefined, index);
    }
  };

  return {
    activateColumn,
    focusFilter,
    navigate,
    previewBrowser,
    primaryEntry,
    selectAt,
    selectByText,
    selectEntry,
    selectedEntries,
    travel,
  };
}
