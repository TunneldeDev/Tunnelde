import { ChevronRight } from "lucide-react";

import { FileTypeIcon } from "@/components/ui/display/FileTypeIcon";
import { Input } from "@/components/ui/form/Field";
import type { FileEntry } from "@/lib/api/types";
import {
  clearDragSource,
  currentDragSource,
  hasDragPayload,
  readDragPayload,
  setDragPayload,
} from "@/lib/files/dnd";
import { fileExtension } from "@/lib/files/view";
import { matchingFileHighlightLabels, resolveFileHighlight } from "@/lib/plugins/files/fileHighlights";
import { cn, formatBytes } from "@/lib/text/format";
import type { FsSource } from "@/lib/api/types";
import type { PaneId, PaneState } from "./model";
import type { useSftpPageModel } from "./useSftpPageModel";
import type { useSftpPageMutations } from "./useSftpPageMutations";
import type { useSftpPageSelection } from "./useSftpPageSelection";

export interface SftpRowContext {
  columnView: boolean;
  cutSet: Set<string>;
  dropTarget: { pane: PaneId; path: string } | null;
  highlightSource: string;
  id: PaneId;
  model: ReturnType<typeof useSftpPageModel>;
  mutations: ReturnType<typeof useSftpPageMutations>;
  positions: Map<string, number>;
  renaming: PaneState["renaming"];
  selectedSet: Set<string>;
  selection: ReturnType<typeof useSftpPageSelection>;
  setDropTarget: (target: { pane: PaneId; path: string } | null) => void;
  source: FsSource;
  state: PaneState;
}

export function SftpRow({
  ancestorIndex,
  context,
  entry,
  index,
}: {
  ancestorIndex?: number;
  context: SftpRowContext;
  entry: FileEntry;
  index: number;
}) {
  const {
    columnView,
    cutSet,
    dropTarget,
    highlightSource,
    id,
    model,
    mutations,
    positions,
    renaming,
    selectedSet,
    selection,
    setDropTarget,
    source,
    state,
  } = context;
  const {
    bodies,
    dateFormatter,
    highlights,
    instanceId,
    locale,
    panesRef,
    patch,
    resolveFileIcon,
    sameFilesystem,
    services,
    t,
  } = model;
  const { activateColumn, navigate, selectEntry, selectedEntries } = selection;
  const { applyEntry, commitRename, handleDrop, openEntryMenu } = mutations;

  const highlight = resolveFileHighlight(
    highlights,
    highlightSource,
    entry.path,
    entry.name,
    entry.isDir,
    ancestorIndex === undefined
      ? (state.listing?.path ?? null)
      : (state.ancestors[ancestorIndex]?.path ?? null),
  );
  const highlightLabel = matchingFileHighlightLabels(
    highlights,
    highlightSource,
    entry.path,
    entry.name,
    entry.isDir,
    ancestorIndex === undefined
      ? (state.listing?.path ?? null)
      : (state.ancestors[ancestorIndex]?.path ?? null),
  ).join("\n");
  const title = highlightLabel || entry.name;
  const branchPath =
    ancestorIndex === undefined
      ? null
      : (state.ancestors[ancestorIndex + 1] ?? state.listing)?.path;
  return (
    <div
      key={entry.path}
      id={
        ancestorIndex === undefined
          ? `${instanceId}-${id}-row-${positions.get(entry.path)}`
          : `${instanceId}-${id}-ancestor-${ancestorIndex}-${index}`
      }
      data-path={entry.path}
      data-highlight-tone={highlight?.tone}
      role="option"
      aria-selected={
        ancestorIndex === undefined ? selectedSet.has(entry.path) : branchPath === entry.path
      }
      className={cn(
        "sftp-row",
        ancestorIndex === undefined && selectedSet.has(entry.path) && "is-selected",
        branchPath === entry.path && "is-branch",
        dropTarget?.pane === id && dropTarget.path === entry.path && "is-drop",
        cutSet.has(entry.path) && "is-cut",
        highlight && `is-highlighted is-highlight-${highlight.tone}`,
      )}
      draggable={!state.busy && renaming?.path !== entry.path}
      onDragStart={(event) => {
        if (panesRef.current[id].state.busy || panesRef.current[id].state.renaming) {
          event.preventDefault();
          return;
        }
        if (ancestorIndex !== undefined) activateColumn(id, ancestorIndex);
        const chosen = selectedEntries(id);
        const items = chosen.some((item) => item.path === entry.path) ? chosen : [entry];
        if (!chosen.some((item) => item.path === entry.path)) {
          patch(id, {
            selectedPaths: [entry.path],
            anchor: entry.path,
            cursor: entry.path,
          });
        }
        setDragPayload(event.dataTransfer, {
          source,
          paneId: `${instanceId}:${id}`,
          items: items.map((item) => ({
            path: item.path,
            name: item.name,
            isDir: item.isDir,
          })),
        });
      }}
      onDragEnd={() => {
        clearDragSource();
        setDropTarget(null);
      }}
      onDragOver={(event) => {
        if (state.busy || !entry.isDir || !hasDragPayload(event.dataTransfer)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const dragged = currentDragSource();
        event.dataTransfer.dropEffect =
          dragged && sameFilesystem(dragged, source) ? "move" : "copy";
        setDropTarget({ pane: id, path: entry.path });
      }}
      onDrop={(event) => {
        if (state.busy || !entry.isDir || !hasDragPayload(event.dataTransfer)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const payload = readDragPayload(event.dataTransfer);
        setDropTarget(null);
        if (payload) {
          handleDrop(id, entry.path, payload);
        }
      }}
      onClick={(event) => {
        if (state.busy || renaming?.path === entry.path) return;
        if (ancestorIndex !== undefined) activateColumn(id, ancestorIndex);
        const mode = event.shiftKey
          ? "range"
          : event.ctrlKey || event.metaKey
            ? "toggle"
            : "single";
        selectEntry(id, entry, mode);
        if (columnView && entry.isDir && mode === "single") navigate(id, entry.path);
      }}
      onDoubleClick={() => {
        if (state.busy || renaming?.path === entry.path) return;
        if (columnView && entry.isDir) return;
        if (ancestorIndex !== undefined) activateColumn(id, ancestorIndex);
        if (entry.isDir) {
          navigate(id, entry.path);
        } else {
          applyEntry(id, entry);
        }
      }}
      onContextMenu={(event) => {
        if (ancestorIndex !== undefined) activateColumn(id, ancestorIndex);
        openEntryMenu(event, id, entry);
      }}
    >
      <span className={cn("sftp-row__icon", entry.isDir && "is-dir")} title={highlightLabel}>
        <FileTypeIcon
          isDir={entry.isDir}
          icon={entry.isDir ? undefined : resolveFileIcon(entry.name)}
          size={16}
        />
      </span>
      {renaming?.path === entry.path ? (
        <Input
          autoFocus
          className="sftp-row__name"
          aria-label={entry.isDir ? t("sftp.folderName") : t("sftp.fileName")}
          value={renaming.value}
          spellCheck={false}
          onFocus={(event) => {
            const dot = entry.isDir ? -1 : event.target.value.lastIndexOf(".");
            event.target.setSelectionRange(0, dot > 0 ? dot : event.target.value.length);
          }}
          onChange={(event) =>
            patch(id, {
              renaming: { path: entry.path, value: event.target.value },
            })
          }
          data-panel-focus={`file:${id}:rename`}
          onBlur={() => {
            if (!services.preserveDraftOnBlur?.()) patch(id, { renaming: null });
          }}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              void commitRename(id);
            }
            if (event.key === "Escape") {
              event.preventDefault();
              patch(id, { renaming: null });
              bodies.current[id]?.focus({ preventScroll: true });
            }
          }}
        />
      ) : (
        <span className="sftp-row__name" title={title}>
          {entry.name}
        </span>
      )}
      <span
        className="sftp-row__type"
        title={
          entry.isDir ? t("sftp.groupFolders") : fileExtension(entry).toLocaleUpperCase(locale)
        }
      >
        {entry.isDir
          ? t("sftp.groupFolders")
          : fileExtension(entry).toLocaleUpperCase(locale) || "—"}
      </span>
      <span className="sftp-row__size">{entry.isDir ? "" : formatBytes(entry.size)}</span>
      <span className="sftp-row__time">
        {entry.modified !== null &&
        Number.isFinite(entry.modified) &&
        !Number.isNaN(new Date(entry.modified).getTime())
          ? dateFormatter.format(entry.modified)
          : ""}
      </span>
      {columnView && entry.isDir ? (
        <ChevronRight className="sftp-row__disclosure" size={12} aria-hidden="true" />
      ) : null}
    </div>
  );
}
