import type { FileEntry, FsSource, Listing } from "@/lib/api/types";

import { joinPath, separatorFor } from "@/lib/files/dnd";
import { pathCrumbs } from "@/lib/files/navigation";

import {
  FILE_COLUMNS,
  DEFAULT_COLUMN_WIDTHS,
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
export const NO_ENTRIES: FileEntry[] = [];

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
