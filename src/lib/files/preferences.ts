import { FILE_VIEW_HABIT_PREFIX, habitStorage } from "@/lib/habits/storage";
import { FILE_COLUMNS, normalizeFileColumns, type FileViewPreferences } from "./view";

const MAX_ENTRIES = 128;
export const fileViewPreferenceKey = (
  windowLabel: string,
  owner: string,
  pane: string,
  source: string,
) => FILE_VIEW_HABIT_PREFIX + JSON.stringify([windowLabel, owner, pane, source]);

export function readFileViewPreferences(
  key: string,
  defaults: FileViewPreferences,
): FileViewPreferences {
  const fallback = { ...defaults, filesGroupBy: defaults.filesGroupBy ?? "none" };
  try {
    const parsed: unknown = JSON.parse(habitStorage.getItem(key) ?? "null");
    if (!parsed || typeof parsed !== "object" || !("view" in parsed)) return fallback;
    const view = (parsed as { view: Record<string, unknown> }).view;
    if (!view || typeof view !== "object") return fallback;
    const widths: NonNullable<FileViewPreferences["filesColumnWidths"]> = {};
    if (view.filesColumnWidths && typeof view.filesColumnWidths === "object") {
      const raw = view.filesColumnWidths as Record<string, unknown>;
      for (const column of FILE_COLUMNS) {
        const value = raw[column];
        if (typeof value === "number" && Number.isFinite(value))
          widths[column] = Math.max(56, Math.min(1000, value));
      }
    }
    return {
      ...(Array.isArray(view.filesColumns)
        ? { filesColumns: normalizeFileColumns(view.filesColumns) }
        : {}),
      ...(Object.keys(widths).length ? { filesColumnWidths: widths } : {}),
      ...(view.filesTreeOpen === true ? { filesTreeOpen: true } : {}),
      ...(view.filesLayout === "details" || view.filesLayout === "columns"
        ? { filesLayout: view.filesLayout }
        : defaults.filesLayout
          ? { filesLayout: defaults.filesLayout }
          : {}),
      filesShowHidden:
        typeof view.filesShowHidden === "boolean" ? view.filesShowHidden : fallback.filesShowHidden,
      filesFoldersFirst:
        typeof view.filesFoldersFirst === "boolean"
          ? view.filesFoldersFirst
          : fallback.filesFoldersFirst,
      filesSortBy: ["name", "size", "modified", "type"].includes(String(view.filesSortBy))
        ? (view.filesSortBy as FileViewPreferences["filesSortBy"])
        : fallback.filesSortBy,
      filesSortDirection:
        view.filesSortDirection === "asc" || view.filesSortDirection === "desc"
          ? view.filesSortDirection
          : fallback.filesSortDirection,
      filesGroupBy: ["none", "type", "modified", "initial"].includes(String(view.filesGroupBy))
        ? (view.filesGroupBy as FileViewPreferences["filesGroupBy"])
        : fallback.filesGroupBy,
    };
  } catch {
    return fallback;
  }
}

export function writeFileViewPreferences(key: string, view: FileViewPreferences): void {
  try {
    habitStorage.setItem(key, JSON.stringify({ view, updatedAt: Date.now() }));
    // Only per-pane layout entries participate in the view cache's eviction.
    const keys = Object.keys(localStorage).filter((item) =>
      item.startsWith(`${FILE_VIEW_HABIT_PREFIX}[`),
    );
    if (keys.length <= MAX_ENTRIES) return;
    const oldest = keys
      .filter((item) => item !== key)
      .sort((a, b) => {
        const timestamp = (item: string): number => {
          try {
            return Number(JSON.parse(habitStorage.getItem(item) ?? "{}").updatedAt) || 0;
          } catch {
            return 0;
          }
        };
        return timestamp(a) - timestamp(b);
      });
    for (const item of oldest.slice(0, keys.length - MAX_ENTRIES)) habitStorage.removeItem(item);
  } catch {
    /* Preferences are optional when browser storage is unavailable. */
  }
}
