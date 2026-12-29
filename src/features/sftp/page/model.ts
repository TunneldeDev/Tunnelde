import type { FileEntry, FsSource, Listing } from "@/lib/api/types";

import { joinPath, separatorFor } from "@/lib/files/dnd";
import { pathCrumbs } from "@/lib/files/navigation";

import {
  FILE_COLUMNS,
  DEFAULT_COLUMN_WIDTHS,
  createGroupedFileViewSelector,
  type FileView,
  type FileViewPreferences,
  type FileKindFilter,
} from "@/lib/files/view";

export type PaneId = "a" | "b";

export const PANE_IDS: PaneId[] = ["a", "b"];
export const SINGLE_PANE_IDS: PaneId[] = ["a"];
export const SFTP_ROW_HEIGHT = 26;
export const SFTP_GROUP_HEIGHT = 26;

export function columnLayout(view: FileViewPreferences) {
  const columns = view.filesColumns ?? [...FILE_COLUMNS];
  const widths = columns.map((column) =>
    Math.max(56, Math.min(1000, view.filesColumnWidths?.[column] ?? DEFAULT_COLUMN_WIDTHS[column])),
  );
  return {
    columns,
    grid: columns
      .map((column, index) =>
        column === "name" ? `18px ${(widths[index] ?? 56) - 24}px` : `${widths[index]}px`,
      )
      .join(" "),
    minimum: `${widths.reduce((a, b) => a + b, 0) + columns.length * 6 + 16}px`,
  };
}

export interface RenameState {
  path: string;
  value: string;
}

export interface CreateState {
  kind: "file" | "folder";
  value: string;
}

export interface PaneState {
  listing: Listing | null;
  tree?: { expanded: string[]; cursor: string };
  treeRevision?: number;
  ancestors: Listing[];
  pathEditing: boolean;
  error: string | null;
  selectedPaths: string[];
  anchor: string | null;
  cursor: string | null;
  history: string[];
  historyIndex: number;
  busy: boolean;
  draft: string | null;
  renaming: RenameState | null;
  creating: CreateState | null;
  revealedPaths: string[];
  filterOpen: boolean;
  filter: string;
  filterKind: FileKindFilter;
  collapsedGroups: string[];
}

export interface PaneModel {
  source: FsSource;
  state: PaneState;
  view: FileViewPreferences;
}

export const EMPTY: PaneState = {
  listing: null,
  ancestors: [],
  pathEditing: false,
  error: null,
  selectedPaths: [],
  anchor: null,
  cursor: null,
  history: [],
  historyIndex: -1,
  busy: false,
  draft: null,
  renaming: null,
  creating: null,
  revealedPaths: [],
  filterOpen: false,
  filter: "",
  filterKind: "all",
  collapsedGroups: [],
};
const NO_ENTRIES: FileEntry[] = [];

function indexView(files: FileView) {
  const positions = new Map<string, number>();
  const previewPaths: string[] = [];
  files.entries.forEach(({ path, isDir }, index) => {
    positions.set(path, index);
    if (!isDir) previewPaths.push(path);
  });
  return { ...files, positions, previewPaths };
}

function visibleSelection(view: ReturnType<typeof indexView>, paths: string[]) {
  const selectedSet = new Set(paths);
  const indices: number[] = [];
  for (const path of selectedSet) {
    const index = view.positions.get(path);
    if (index !== undefined) indices.push(index);
  }
  // Toggle and provider selections can arrive in a different order from the rows.
  indices.sort((a, b) => a - b);
  return { paths, selectedSet, selected: indices.map((index) => view.entries[index]!) };
}

/** Keep derived data local to one pane, outside its restorable view state. */
export function createPaneViewSelector() {
  const group = createGroupedFileViewSelector();
  let indexed: ReturnType<typeof indexView> | undefined;
  let selection: ReturnType<typeof visibleSelection> | undefined;
  return ({ state, view }: PaneModel, collator: Intl.Collator, listing = state.listing) => {
    const files = group(
      listing?.entries ?? NO_ENTRIES,
      view,
      collator,
      state.revealedPaths,
      { query: state.filter, kind: state.filterKind },
      state.collapsedGroups,
    );
    if (indexed?.entries !== files.entries) {
      indexed = indexView(files);
      selection = undefined;
    }
    if (selection?.paths !== state.selectedPaths)
      selection = visibleSelection(indexed, state.selectedPaths);
    const path = state.cursor ?? state.selectedPaths.at(-1);
    const primaryIndex = path === undefined ? -1 : (indexed.positions.get(path) ?? -1);
    return {
      ...indexed,
      selectedSet: selection.selectedSet,
      selected: selection.selected,
      primaryIndex,
      primary: files.entries[primaryIndex] ?? null,
    };
  };
}

export function revealDirectory(tree: PaneState["tree"], source: FsSource, path: string) {
  const branch = pathCrumbs(path, source).map((crumb) => crumb.path);
  return {
    expanded: [...new Set([...(tree?.expanded ?? []), ...branch])],
    cursor: branch.at(-1) ?? path,
  };
}

export function joinIn(source: FsSource, directory: string, name: string): string {
  return joinPath(directory, name, separatorFor(source, directory));
}

export function other(id: PaneId): PaneId {
  return id === "a" ? "b" : "a";
}

export type TransferKey =
  "sftp.upload" | "sftp.download" | "sftp.copyToServer" | "sftp.copyToFolder";

export function transferKey(from: FsSource, to: FsSource): TransferKey {
  if (from.kind === "local" && to.kind === "remote") {
    return "sftp.upload";
  }
  if (from.kind === "remote" && to.kind === "local") {
    return "sftp.download";
  }
  if (from.kind === "remote" && to.kind === "remote") {
    return "sftp.copyToServer";
  }
  return "sftp.copyToFolder";
}
