import { isTextTarget } from "@/lib/keyboard/registry";
import {
  ArrowLeftRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Eye,
  ChevronRight,
  Search,
  File as FileIcon,
  FilePlus,
  Folder,
  FolderPlus,
  RotateCw,
  X,
  PanelRightOpen,
  GripVertical,
} from "lucide-react";

import { IconButton } from "@/components/ui/form/Button";
import { Input } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import { FileViewMenu } from "../FileViewMenu";
import { FilePathBar } from "../FilePathBar";
import { FileTypeSelect } from "../FileTypeSelect";

import { fitFileColumn } from "@/lib/files/columnWidth";
import { pathForEditing } from "@/lib/files/navigation";
import type { FileEntry } from "@/lib/api/types";

import {
  currentDragSource,
  hasDragPayload,
  parentOf,
  readDragPayload,
  sameSource,
} from "@/lib/files/dnd";

import {
  FILE_COLUMNS,
  DEFAULT_COLUMN_WIDTHS,
  type FileColumn,
  visibleFiles,
  type FileViewPreferences,
  type FileKindFilter,
} from "@/lib/files/view";

import { cn } from "@/lib/text/format";

import { SearchField } from "@/components/ui/form/SearchField";
import { fileHighlightSource } from "@/lib/plugins/fileHighlights";

import { clearFilePaneDrag, FILE_PANE_MIME } from "@/lib/session/filePaneDrag";

import type { useSftpPageModel } from "./useSftpPageModel";
import type { useSftpPageSelection } from "./useSftpPageSelection";
import type { useSftpPageMutations } from "./useSftpPageMutations";
import { columnLayout, other, transferKey, type PaneId } from "./model";
import { SftpRow } from "./SftpRow";

export function SftpPane({
  id,
  model: pageModel,
  selection,
  mutations,
}: {
  id: PaneId;
  model: ReturnType<typeof useSftpPageModel>;
  selection: ReturnType<typeof useSftpPageSelection>;
  mutations: ReturnType<typeof useSftpPageMutations>;
}) {
  const {
    active,
    beginColumnResize,
    beginFilePaneDrag,
    bodies,
    clip,
    collator,
    columnReorder,
    dateFormatter,
    dropTarget,
    FileBrowserSurface,
    fs,
    instanceId,
    keyForSource,
    load,
    locale,
    panes,
    panesRef,
    patch,
    rememberColumnScroll,
    renderedEntries,
    requested,
    sameFilesystem,
    services,
    setActive,
    setDropTarget,
    setRemotePane,
    single,
    sourceOptions,
    t,
    tabId,
    updateView,
  } = pageModel;
  const { activateColumn, navigate, selectByText, selectEntry, travel, focusFilter } = selection;
  const {
    applyEntry,
    chooseSource,
    commitCreate,
    filePaneOptions,
    handleDrop,
    onKeyDown,
    openEntryMenu,
    previewEntry,
    refreshPane,
    retainOtherPane,
    startCreate,
    transferSelected,
  } = mutations;

  const renderPane = (id: PaneId) => {
    const model = panes[id];
    const state = model.state;
    const source = model.source;
    const view = model.view;
    const fileView = renderedEntries[id];
    const entries = fileView.entries;
    const positions = new Map(entries.map((entry, index) => [entry.path, index]));
    const groupLabel = (key: string) => {
      if (view.filesGroupBy === "type")
        return key === "folders"
          ? t("sftp.groupFolders")
          : key === "files"
            ? t("sftp.groupFiles")
            : t("sftp.extensionType", {
                extension: key.slice("extension:".length).toLocaleUpperCase(locale),
              });
      if (view.filesGroupBy === "modified")
        return key === "unknown"
          ? t("sftp.unknownDate")
          : dateFormatter.format(new Date(`${key}T12:00:00`));
      return key;
    };
    const draft = state.draft ?? pathForEditing(state.listing?.path ?? "", source);
    const columnView = view.filesLayout === "columns";
    const { columns, grid, minimum } = columnLayout(view);
    const columnIndex = (column: FileColumn) => {
      const index = columns.indexOf(column);
      if (index < 0) return 0;
      return 1 + index + (columns.indexOf("name") < index ? 1 : 0);
    };
    const resizeColumn = (column: FileColumn, event: React.PointerEvent<HTMLElement>) => {
      const origin = event.clientX;
      const start = view.filesColumnWidths?.[column] ?? DEFAULT_COLUMN_WIDTHS[column];
      const pane = event.currentTarget.closest<HTMLElement>(".sftp-pane");
      const handle = event.currentTarget;
      let width = start;
      const preview = (next: FileViewPreferences) => {
        const layout = columnLayout(next);
        pane?.style.setProperty("--sftp-columns", layout.grid);
        pane?.style.setProperty("--sftp-min-width", layout.minimum);
        handle.setAttribute(
          "aria-valuenow",
          String(next.filesColumnWidths?.[column] ?? DEFAULT_COLUMN_WIDTHS[column]),
        );
      };
      const move = (next: PointerEvent) => {
        const current = panesRef.current[id];
        if (!Number.isFinite(next.clientX) || !sameSource(current.source, source)) return;
        width = Math.max(56, Math.min(1000, Math.round(start + next.clientX - origin)));
        preview({
          ...current.view,
          filesColumnWidths: { ...current.view.filesColumnWidths, [column]: width },
        });
      };
      beginColumnResize(event, {
        move,
        commit: () => {
          if (!sameSource(panesRef.current[id].source, source)) {
            preview(panesRef.current[id].view);
            return;
          }
          updateView(id, {
            filesColumnWidths: { ...panesRef.current[id].view.filesColumnWidths, [column]: width },
          });
        },
        cancel: () => preview(panesRef.current[id].view),
      });
    };
    const renaming = state.renaming;
    const creating = state.creating;
    const selectedSet = new Set(state.selectedPaths);
    const highlightSource = fileHighlightSource(source);
    const selectedCount = entries.filter((entry) => selectedSet.has(entry.path)).length;
    const previewTarget =
      selectedCount === 1
        ? entries.find((entry) => selectedSet.has(entry.path) && !entry.isDir)
        : undefined;
    const cutSet =
      clip?.action === "cut" && sameSource(clip.source, source)
        ? new Set(clip.items.map((item) => item.path))
        : new Set<string>();
    const primary =
      entries.find(
        (item) =>
          item.path === (state.cursor ?? state.selectedPaths[state.selectedPaths.length - 1]),
      ) ?? null;

    const rowContext = {
      columnView,
      cutSet,
      dropTarget,
      highlightSource,
      id,
      model: pageModel,
      mutations,
      positions,
      renaming,
      selectedSet,
      selection,
      setDropTarget,
      source,
      state,
    };
    const renderRow = (entry: FileEntry, index: number, ancestorIndex?: number) => (
      <SftpRow
        ancestorIndex={ancestorIndex}
        context={rowContext}
        entry={entry}
        index={index}
        key={entry.path}
      />
    );

    return (
      <section
        key={id}
        className={cn("sftp-pane", active === id && "is-active")}
        data-pane={id}
        style={
          {
            "--sftp-columns": grid,
            "--sftp-min-width": minimum,
            "--sftp-icon-column": columnIndex("name"),
            "--sftp-name-column": columnIndex("name") + 1,
            "--sftp-type-column": columnIndex("type") || "auto",
            "--sftp-size-column": columnIndex("size") || "auto",
            "--sftp-modified-column": columnIndex("modified") || "auto",
          } as React.CSSProperties
        }
        data-hide-type={!columns.includes("type") || undefined}
        data-hide-size={!columns.includes("size") || undefined}
        data-hide-modified={!columns.includes("modified") || undefined}
        onMouseDown={() => setActive(id)}
        onFocusCapture={() => setActive(id)}
      >
        <header className="sftp-pane__head">
          {!single && (
            <span
              className="sftp-pane__drag"
              draggable={!!state.listing}
              title={t("sftp.detachPanel")}
              aria-label={t("sftp.detachPanel")}
              onDragStart={(event) => {
                if (!state.listing) {
                  event.preventDefault();
                  return;
                }
                const detached = filePaneOptions(id);
                const rect = event.currentTarget.closest(".sftp-pane")?.getBoundingClientRect();
                const token = beginFilePaneDrag(
                  detached.pane,
                  detached.title,
                  () => retainOtherPane(id),
                  rect ? { width: rect.width, height: rect.height } : undefined,
                );
                event.dataTransfer.setData(FILE_PANE_MIME, token);
                event.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={clearFilePaneDrag}
            >
              <GripVertical size={14} aria-hidden="true" />
            </span>
          )}
          <Select
            label={t("sftp.source")}
            footerAction={{ label: t("sftp.connectRemote"), onSelect: () => setRemotePane(id) }}
            value={keyForSource(source)}
            options={sourceOptions}
            onChange={(value) => chooseSource(id, value)}
          />
          <div className="sftp-pane__actions">
            <div className="sftp-pane__action-group">
              <IconButton
                label={t("sftp.back")}
                size="sm"
                disabled={state.historyIndex <= 0 || state.busy}
                onClick={() => travel(id, -1)}
              >
                <ArrowLeft size={13} />
              </IconButton>
              <IconButton
                label={t("sftp.forward")}
                size="sm"
                disabled={state.historyIndex >= state.history.length - 1 || state.busy}
                onClick={() => travel(id, 1)}
              >
                <ArrowRight size={13} />
              </IconButton>
              <IconButton
                label={t("sftp.up")}
                size="sm"
                disabled={
                  !state.listing ||
                  state.busy ||
                  parentOf(state.listing.path) === state.listing.path
                }
                onClick={() => state.listing && navigate(id, parentOf(state.listing.path))}
              >
                <ArrowUp size={13} />
              </IconButton>
              <IconButton label={t("sftp.refresh")} size="sm" onClick={() => refreshPane(id)}>
                <RotateCw size={13} />
              </IconButton>
            </div>
            <div className="sftp-pane__action-group">
              <IconButton
                label={t("sftp.preview")}
                size="sm"
                disabled={state.busy || !previewTarget}
                onClick={() => previewTarget && previewEntry(id, previewTarget)}
              >
                <Eye size={13} />
              </IconButton>
              <IconButton
                label={t("sftp.newFile")}
                size="sm"
                disabled={!state.listing || state.busy}
                onClick={() => startCreate(id, "file")}
              >
                <FilePlus size={13} />
              </IconButton>
              <IconButton
                label={t("sftp.newFolder")}
                size="sm"
                disabled={!state.listing || state.busy}
                onClick={() => startCreate(id, "folder")}
              >
                <FolderPlus size={13} />
              </IconButton>
              {!single ? (
                <IconButton
                  label={t(transferKey(source, panes[other(id)].source))}
                  size="sm"
                  disabled={
                    state.busy ||
                    panes[other(id)].state.busy ||
                    selectedCount === 0 ||
                    !panes[other(id)].state.listing
                  }
                  onClick={() => transferSelected(id)}
                >
                  <ArrowLeftRight size={13} />
                </IconButton>
              ) : null}
            </div>
            <div className="sftp-pane__action-group">
              {!single ? (
                <IconButton
                  label={t("sftp.detachPanel")}
                  size="sm"
                  disabled={!state.listing}
                  onClick={() => {
                    const detached = filePaneOptions(id);
                    const newTabId = services.workspace.openFilePane(detached.pane, detached.title);
                    services.workspace.splitTab(newTabId, "row");
                    retainOtherPane(id);
                  }}
                >
                  <PanelRightOpen size={13} />
                </IconButton>
              ) : null}
              <FileViewMenu
                view={view}
                onChange={(change) =>
                  updateView(
                    id,
                    change,
                    change.filesGroupBy !== undefined ? { collapsedGroups: [] } : {},
                  )
                }
                onReset={() => {
                  const defaults = services.getState().settings;
                  updateView(
                    id,
                    {
                      filesShowHidden: defaults.filesShowHidden,
                      filesFoldersFirst: defaults.filesFoldersFirst,
                      filesSortBy: defaults.filesSortBy,
                      filesSortDirection: defaults.filesSortDirection,
                      filesGroupBy: "none",
                      filesLayout: "details",
                      filesColumns: [...FILE_COLUMNS],
                      filesColumnWidths: {},
                    },
                    { filter: "", filterKind: "all", filterOpen: false, collapsedGroups: [] },
                  );
                }}
              />
              <IconButton
                label={t("sftp.filterFiles")}
                size="sm"
                active={state.filterOpen}
                onClick={() =>
                  state.filterOpen
                    ? updateView(id, {}, { filterOpen: false, filter: "", filterKind: "all" })
                    : focusFilter(id)
                }
              >
                <Search size={13} />
              </IconButton>
            </div>
          </div>
        </header>

        <FilePathBar
          list={fs.list}
          captureKey={`file:${id}`}
          preserveDraftOnBlur={services.preserveDraftOnBlur}
          key={keyForSource(source)}
          source={source}
          path={state.listing?.path ?? ""}
          draft={draft}
          editing={state.pathEditing}
          busy={state.busy}
          view={view}
          history={state.history}
          onDraft={(value) => patch(id, { draft: value })}
          onEditing={(editing) =>
            patch(id, { pathEditing: editing, ...(!editing ? { draft: null } : {}) })
          }
          onFinishEditing={() => bodies.current[id]?.focus({ preventScroll: true })}
          onNavigate={(path) => navigate(id, path)}
        />

        {state.filterOpen ? (
          <div
            className="sftp-pane__filter"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.stopPropagation();
                updateView(id, {}, { filter: "", filterKind: "all", filterOpen: false });
                bodies.current[id]?.focus();
              }
            }}
          >
            <SearchField
              data-panel-focus={`file:${id}:filter`}
              aria-label={t("sftp.filterFiles")}
              filterKeys={["name", "ext", "type", "is", "path", "size", "modified"]}
              placeholder={t("sftp.filterPlaceholder")}
              spellCheck={false}
              value={state.filter}
              onChange={(value) => updateView(id, {}, { filter: value })}
              presets={[
                { key: "type", value: "file", label: t("searchUi.file"), exclusive: true },
                { key: "type", value: "folder", label: t("searchUi.folder"), exclusive: true },
                { key: "ext", value: "", label: t("searchUi.extension") },
                { key: "size", value: ">10MB", label: t("searchUi.size") },
                { key: "is", value: "hidden", label: t("searchUi.hidden") },
                { key: "modified", value: "", label: t("searchUi.date") },
                { key: "path", value: "", label: t("searchUi.path") },
              ]}
            />
            <Select
              label={t("sftp.filterKind")}
              value={state.filterKind}
              options={[
                { value: "all", label: t("sftp.filterAll") },
                { value: "files", label: t("sftp.filterOnlyFiles") },
                { value: "folders", label: t("sftp.filterOnlyFolders") },
              ]}
              onChange={(value) => updateView(id, {}, { filterKind: value as FileKindFilter })}
            />
            <IconButton
              label={t("sftp.closeFilter")}
              size="sm"
              onClick={() => {
                updateView(id, {}, { filter: "", filterKind: "all", filterOpen: false });
                bodies.current[id]?.focus();
              }}
            >
              <X size={12} />
            </IconButton>
          </div>
        ) : null}
        <FileBrowserSurface
          paneId={`${instanceId}:${id}`}
          tabId={tabId}
          source={source}
          path={state.listing?.path ?? null}
          entries={entries}
          selectedPaths={state.selectedPaths}
          busy={state.busy}
          error={state.error}
          suspended={!!creating || !!renaming}
          actions={{
            validate: () => {
              const current = panesRef.current[id];
              return (
                sameSource(current.source, source) &&
                current.state.listing === state.listing &&
                !current.state.busy &&
                !current.state.creating &&
                !current.state.renaming
              );
            },
            navigate: (path) => navigate(id, path),
            refresh: () => {
              void load(id, requested.current[id].path);
            },
            select: (paths) => {
              patch(id, {
                selectedPaths: [...paths],
                cursor: paths.at(-1) ?? null,
                anchor: paths[0] ?? null,
              });
              setActive(id);
            },
            open: (entry, preview) => (preview ? previewEntry(id, entry) : applyEntry(id, entry)),
          }}
        >
          <div
            className={cn(
              columnView ? "sftp-miller" : "sftp-details",
              dropTarget?.pane === id && dropTarget.path === "" && "is-drop",
            )}
          >
            {columnView
              ? state.ancestors.map((listing, columnIndex) => (
                  <div className="sftp-miller__column" key={listing.path}>
                    <div className="sftp-miller__heading" title={listing.path}>
                      {listing.path}
                    </div>
                    <div
                      className={cn(
                        "sftp-pane__body",
                        dropTarget?.pane === id && dropTarget.path === listing.path && "is-drop",
                      )}
                      data-column-path={listing.path}
                      data-panel-scroll={`file:${id}:column:${columnIndex}`}
                      onScroll={(event) =>
                        rememberColumnScroll(id, listing.path, event.currentTarget.scrollTop)
                      }
                      data-panel-focus={`file:${id}:column:${columnIndex}`}
                      role="listbox"
                      tabIndex={0}
                      aria-label={listing.path}
                      aria-multiselectable="true"
                      onFocus={(event) => {
                        if (event.target === event.currentTarget)
                          event.currentTarget
                            .querySelector<HTMLInputElement>(".sftp-type-select")
                            ?.focus({ preventScroll: true });
                      }}
                      onKeyDown={(event) => {
                        const proxy = (event.target as HTMLElement).classList.contains(
                          "sftp-type-select",
                        );
                        if (
                          (isTextTarget(event.target) && !proxy) ||
                          event.nativeEvent.isComposing ||
                          event.nativeEvent.keyCode === 229
                        )
                          return;
                        if (
                          proxy &&
                          event.key.length === 1 &&
                          !event.ctrlKey &&
                          !event.metaKey &&
                          !event.altKey
                        )
                          return;
                        const branch = (state.ancestors[columnIndex + 1] ?? state.listing)?.path;
                        activateColumn(id, columnIndex);
                        const entry = listing.entries.find((item) => item.path === branch);
                        if (entry) selectEntry(id, entry, "single");
                        onKeyDown(event, id);
                      }}
                      onContextMenu={(event) => {
                        if ((event.target as HTMLElement).closest(".sftp-row")) return;
                        activateColumn(id, columnIndex);
                        openEntryMenu(event, id, null);
                      }}
                      onDragOver={(event) => {
                        if (state.busy || !hasDragPayload(event.dataTransfer)) return;
                        event.preventDefault();
                        event.stopPropagation();
                        setDropTarget({ pane: id, path: listing.path });
                        const dragged = currentDragSource();
                        event.dataTransfer.dropEffect =
                          dragged && sameFilesystem(dragged, source) ? "move" : "copy";
                      }}
                      onDrop={(event) => {
                        if (state.busy || !hasDragPayload(event.dataTransfer)) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const payload = readDragPayload(event.dataTransfer);
                        setDropTarget(null);
                        if (payload) handleDrop(id, listing.path, payload);
                      }}
                    >
                      <FileTypeSelect
                        focusKey={`file:${id}:column:${columnIndex}:type`}
                        onText={(text, at) => {
                          activateColumn(id, columnIndex);
                          selectByText(id, text, at);
                        }}
                      />
                      {visibleFiles(listing.entries, view, collator).map((entry, index) =>
                        renderRow(entry, index, columnIndex),
                      )}
                    </div>
                  </div>
                ))
              : null}
            <div
              className={cn(
                "sftp-pane__scroll",
                columnView && "sftp-miller__column",
                dropTarget?.pane === id && dropTarget.path === "" && "is-drop",
              )}
              key="current"
            >
              {columnView ? (
                <div className="sftp-miller__heading" title={state.listing?.path}>
                  {state.listing?.path}
                </div>
              ) : (
                <table className="sftp-columns" aria-label={t("sftp.sortColumns")}>
                  <thead>
                    <tr>
                      {columns.map((sort) => (
                        <th
                          key={sort}
                          className={`sftp-columns__${sort}`}
                          scope="col"
                          title={t("sftp.columnHeaderHint")}
                          aria-label={t(
                            sort === "name"
                              ? "sftp.sortName"
                              : sort === "type"
                                ? "sftp.sortType"
                                : sort === "size"
                                  ? "sftp.sortSize"
                                  : "sftp.sortModified",
                          )}
                          data-column-key={sort}
                          style={{
                            gridColumn:
                              sort === "name" ? `${columnIndex(sort)} / span 2` : columnIndex(sort),
                          }}
                          aria-sort={
                            view.filesSortBy === sort
                              ? view.filesSortDirection === "asc"
                                ? "ascending"
                                : "descending"
                              : "none"
                          }
                        >
                          <button
                            type="button"
                            onPointerDown={(event) => {
                              columnReorder.start(
                                event,
                                (target, after) => {
                                  const current = panesRef.current[id];
                                  if (!sameSource(current.source, source)) return;
                                  const visible = current.view.filesColumns ?? [...FILE_COLUMNS];
                                  if (
                                    !visible.includes(sort) ||
                                    !visible.includes(target as FileColumn)
                                  )
                                    return;
                                  const next = visible.filter((item) => item !== sort);
                                  next.splice(
                                    next.indexOf(target as FileColumn) + Number(after),
                                    0,
                                    sort,
                                  );
                                  updateView(id, { filesColumns: next });
                                },
                                event.currentTarget.closest<HTMLElement>(".sftp-pane__scroll"),
                              );
                            }}
                            onClick={(event) => {
                              if (columnReorder.suppressClick(event)) return;
                              updateView(id, {
                                filesSortBy: sort,
                                filesSortDirection:
                                  view.filesSortBy === sort && view.filesSortDirection === "asc"
                                    ? "desc"
                                    : "asc",
                              });
                            }}
                          >
                            <span>
                              {t(
                                sort === "name"
                                  ? "sftp.sortName"
                                  : sort === "type"
                                    ? "sftp.sortType"
                                    : sort === "size"
                                      ? "sftp.sortSize"
                                      : "sftp.sortModified",
                              )}
                            </span>
                            {view.filesSortBy === sort ? (
                              <ArrowUp
                                size={11}
                                className={
                                  view.filesSortDirection === "desc" ? "is-desc" : undefined
                                }
                                aria-hidden="true"
                              />
                            ) : null}
                          </button>
                          <span
                            className="sftp-columns__resize"
                            role="separator"
                            aria-orientation="vertical"
                            tabIndex={0}
                            aria-valuemin={56}
                            aria-valuemax={1000}
                            aria-valuenow={
                              view.filesColumnWidths?.[sort] ?? DEFAULT_COLUMN_WIDTHS[sort]
                            }
                            aria-label={`${t("sftp.sortColumns")}: ${t(sort === "name" ? "sftp.sortName" : sort === "type" ? "sftp.sortType" : sort === "size" ? "sftp.sortSize" : "sftp.sortModified")}`}
                            onDragStart={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                            }}
                            onDoubleClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              updateView(id, {
                                filesColumnWidths: {
                                  ...view.filesColumnWidths,
                                  [sort]: fitFileColumn(event.currentTarget.closest("th")!, sort),
                                },
                              });
                            }}
                            title={t("sftp.resizeColumnHint")}
                            onPointerDown={(event) => resizeColumn(sort, event)}
                            onKeyDown={(event) => {
                              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                              event.preventDefault();
                              event.stopPropagation();
                              const current =
                                view.filesColumnWidths?.[sort] ?? DEFAULT_COLUMN_WIDTHS[sort];
                              const delta =
                                (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 50 : 10);
                              updateView(id, {
                                filesColumnWidths: {
                                  ...view.filesColumnWidths,
                                  [sort]: Math.max(56, Math.min(1000, current + delta)),
                                },
                              });
                            }}
                          />
                        </th>
                      ))}
                    </tr>
                  </thead>
                </table>
              )}

              <div
                data-panel-scroll={`file:${id}:body`}
                data-panel-focus={`file:${id}:body`}
                ref={(element) => {
                  bodies.current[id] = element;
                }}
                className={cn(
                  "sftp-pane__body",
                  dropTarget?.pane === id && dropTarget.path === "" && "is-drop",
                )}
                data-column-path={state.listing?.path}
                onScroll={(event) => {
                  if (columnView && state.listing)
                    rememberColumnScroll(id, state.listing.path, event.currentTarget.scrollTop);
                }}
                tabIndex={0}
                role="listbox"
                aria-multiselectable="true"
                aria-busy={state.busy}
                aria-label={t("sftp.title")}
                aria-activedescendant={
                  primary
                    ? `${instanceId}-${id}-row-${entries.findIndex((item) => item.path === primary.path)}`
                    : undefined
                }
                onKeyDown={(event) => onKeyDown(event, id)}
                onFocus={(event) => {
                  if (event.target === event.currentTarget)
                    event.currentTarget
                      .querySelector<HTMLInputElement>(".sftp-type-select")
                      ?.focus({ preventScroll: true });
                }}
                onContextMenu={(event) => {
                  if (!(event.target as HTMLElement).closest(".sftp-row")) {
                    openEntryMenu(event, id, null);
                  }
                }}
                onDragOver={(event) => {
                  if (state.busy || !hasDragPayload(event.dataTransfer)) {
                    return;
                  }
                  event.preventDefault();
                  const dragged = currentDragSource();
                  event.dataTransfer.dropEffect =
                    dragged && sameFilesystem(dragged, source) ? "move" : "copy";
                  setDropTarget({ pane: id, path: "" });
                }}
                onDragLeave={(event) => {
                  if (
                    !(event.relatedTarget instanceof Node) ||
                    !event.currentTarget.contains(event.relatedTarget)
                  )
                    setDropTarget(null);
                }}
                onDrop={(event) => {
                  if (state.busy || !hasDragPayload(event.dataTransfer)) return;
                  event.preventDefault();
                  event.stopPropagation();
                  const payload = readDragPayload(event.dataTransfer);
                  setDropTarget(null);
                  if (payload && state.listing) {
                    handleDrop(id, state.listing.path, payload);
                  }
                }}
              >
                <FileTypeSelect
                  focusKey={`file:${id}:type`}
                  onText={(text, at) => selectByText(id, text, at)}
                />
                {state.error ? <p className="sftp-pane__error">{state.error}</p> : null}
                {!state.busy && state.listing && fileView.total === 0 && !creating ? (
                  <p className="sftp-pane__empty">
                    {t(
                      state.filter || state.filterKind !== "all" ? "sftp.noMatches" : "sftp.empty",
                    )}
                  </p>
                ) : null}

                {creating ? (
                  <div className="sftp-row is-creating">
                    <span className="sftp-row__icon">
                      {creating.kind === "folder" ? <Folder size={13} /> : <FileIcon size={13} />}
                    </span>
                    <Input
                      autoFocus
                      className="sftp-row__name"
                      value={creating.value}
                      spellCheck={false}
                      aria-label={
                        creating.kind === "folder" ? t("sftp.folderName") : t("sftp.fileName")
                      }
                      placeholder={
                        creating.kind === "folder" ? t("sftp.folderName") : t("sftp.fileName")
                      }
                      onChange={(event) =>
                        patch(id, { creating: { kind: creating.kind, value: event.target.value } })
                      }
                      data-panel-focus={`file:${id}:create`}
                      onBlur={() => {
                        if (!services.preserveDraftOnBlur?.()) patch(id, { creating: null });
                      }}
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void commitCreate(id);
                        }
                        if (event.key === "Escape") {
                          event.preventDefault();
                          patch(id, { creating: null });
                          bodies.current[id]?.focus({ preventScroll: true });
                        }
                      }}
                    />
                  </div>
                ) : null}

                {fileView.groups.map((group) => (
                  <div key={group.key} role="presentation">
                    {view.filesGroupBy && view.filesGroupBy !== "none" ? (
                      <button
                        type="button"
                        className="sftp-group"
                        aria-expanded={!group.collapsed}
                        onKeyDown={(event) => event.stopPropagation()}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onClick={() =>
                          updateView(
                            id,
                            {},
                            {
                              collapsedGroups: group.collapsed
                                ? state.collapsedGroups.filter((key) => key !== group.key)
                                : [...state.collapsedGroups, group.key],
                            },
                          )
                        }
                      >
                        <ChevronRight
                          size={12}
                          className={!group.collapsed ? "is-expanded" : undefined}
                        />
                        <span>{groupLabel(group.key)}</span>
                        <span className="sftp-group__count">{group.entries.length}</span>
                      </button>
                    ) : null}
                    {!group.collapsed
                      ? group.entries.map((entry) => renderRow(entry, positions.get(entry.path)!))
                      : null}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </FileBrowserSurface>
        <footer className="sftp-pane__foot">
          <span className="sftp-pane__status" role="status" aria-live="polite" aria-atomic="true">
            {state.busy
              ? t("sftp.loading")
              : state.listing
                ? t("sftp.itemCount", { count: fileView.total })
                : "—"}
          </span>
          {selectedCount > 1 ? (
            <span className="sftp-pane__selection">
              {t("sftp.selectedCount", { count: selectedCount })}
            </span>
          ) : primary ? (
            <span className="sftp-pane__selection">{primary.name}</span>
          ) : null}
        </footer>
      </section>
    );
  };

  return renderPane(id);
}
