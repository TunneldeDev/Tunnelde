import "./file-drop.css";
import { Input } from "@/components/ui/form/Field";
import type { FileEntry, Listing } from "@/lib/api/types";
import { sameSource, sourceKey } from "@/lib/files/dnd";
import { DirectoryTree } from "./DirectoryTree";
import { visibleFiles, type FileColumn } from "@/lib/files/view";
import { isTextTarget } from "@/lib/keyboard/registry";
import { fileHighlightSource } from "@/lib/plugins/files/fileHighlights";
import { cn } from "@/lib/text/format";
import {
  Ban,
  Check,
  Copy,
  FolderInput,
  FolderOpen,
  ChevronRight,
  File as FileIcon,
  Folder,
} from "lucide-react";
import { useMemo } from "react";
import { FileTypeSelect } from "../components/FileTypeSelect";
import { columnLayout, SFTP_GROUP_HEIGHT, SFTP_ROW_HEIGHT, type PaneId } from "./model";
import { SftpPaneToolbar } from "./SftpPaneToolbar";
import { SftpRow } from "./SftpRow";
import { VirtualList } from "./virtualList";
import type { useSftpPageModel } from "./useSftpPageModel";
import type { useSftpPageMutations } from "./useSftpPageMutations";
import type { useSftpPageSelection } from "./useSftpPageSelection";
export interface SftpPaneProps {
  id: PaneId;
  model: ReturnType<typeof useSftpPageModel>;
  selection: ReturnType<typeof useSftpPageSelection>;
  mutations: ReturnType<typeof useSftpPageMutations>;
}
export function SftpPane({ id, model: pageModel, selection, mutations }: SftpPaneProps) {
  const {
    active,
    bodies: bodiesRef,
    clip,
    collator,
    dateFormatter,
    FileBrowserSurface,
    instanceId,
    load,
    locale,
    panes,
    panesRef,
    patch,
    rememberColumnScroll,
    renderedEntries,
    requested,
    services,
    setActive,
    t,
    tabId,
    updateView,
  } = pageModel;
  const { activateColumn, navigate, selectByText, selectEntry } = selection;
  const { applyEntry, commitCreate, drop, onKeyDown, openEntryMenu, previewEntry } = mutations;

  const model = panes[id];
  const state = model.state;
  const source = model.source;
  const preview = drop.preview;
  const target =
    preview?.pane === id &&
    !state.busy &&
    !state.error &&
    (preview.column === state.listing || state.ancestors.includes(preview.column))
      ? preview
      : null;
  const background = target && !target.folder && target.effect !== "none" ? target.column : null;
  const DropIcon = target?.effect === "none" ? Ban : target?.effect === "move" ? FolderInput : Copy;
  const view = model.view;
  const fileView = renderedEntries[id];
  const { entries, positions, selectedSet, selected, primary, primaryIndex } = fileView;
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
  const columnView = view.filesLayout === "columns";
  const { columns, grid, minimum } = columnLayout(view);
  const columnIndex = (column: FileColumn) => {
    const index = columns.indexOf(column);
    if (index < 0) return 0;
    return 1 + index + (columns.indexOf("name") < index ? 1 : 0);
  };
  const renaming = state.renaming;
  const creating = state.creating;
  const highlightSource = fileHighlightSource(source);
  const selectedCount = selected.length;
  const cutSet =
    clip?.action === "cut" && sameSource(clip.source, source)
      ? new Set(clip.items.map((item) => item.path))
      : new Set<string>();

  const rowContext = {
    columnView,
    cutSet,
    highlightSource,
    id,
    model: pageModel,
    mutations,
    positions,
    renaming,
    selectedSet,
    selection,
    source,
    state,
  };
  const renderDropZones = (listing: Listing | null) => {
    if (!target || target.column !== listing) return null;
    const { bounds, folder, effect, currentEffect } = target;
    const FolderIcon = effect === "none" ? Ban : Check;
    const CurrentIcon = currentEffect === "none" ? Ban : folder ? FolderOpen : Check;
    return (
      <div className="sftp-drop-zones" style={bounds} aria-hidden="true">
        {folder ? (
          <span
            className="sftp-drop-folder is-active"
            style={{ top: folder.top, height: folder.height }}
            data-drop-zone="folder"
            data-effect={effect}
          >
            <FolderIcon size={14} />
            <span>{folder.name}</span>
          </span>
        ) : null}
        <span
          className={cn("sftp-drop-current", !folder && "is-active")}
          data-drop-zone="current"
          data-effect={currentEffect}
        >
          <CurrentIcon size={18} />
          <span>{t("sftp.dropCurrent")}</span>
          {currentEffect === "none" ? <span>{t("sftp.dropBlocked")}</span> : null}
        </span>
      </div>
    );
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
  const columnRows = useMemo(
    () =>
      state.ancestors.map((listing) =>
        visibleFiles(listing.entries, view, collator).map((entry) => ({
          key: `entry:${entry.path}`,
          entry,
        })),
      ),
    [collator, state.ancestors, view],
  );
  const rows = useMemo(
    () =>
      fileView.groups.flatMap((group) => [
        ...(view.filesGroupBy && view.filesGroupBy !== "none"
          ? [{ key: `group:${group.key}`, kind: "group" as const, group }]
          : []),
        ...(group.collapsed
          ? []
          : group.entries.map((entry) => ({
              key: `entry:${entry.path}`,
              kind: "entry" as const,
              entry,
            }))),
      ]),
    [fileView.groups, view.filesGroupBy],
  );
  const pinnedPaths = [renaming?.path, drop.dragged?.pane === id ? drop.dragged.path : null];
  const pinnedKeys = pinnedPaths.flatMap((path) => (path ? ["entry:" + path] : []));
  const renderVirtualRow = (row: (typeof rows)[number], index: number, ancestorIndex?: number) =>
    row.kind === "entry" ? (
      renderRow(row.entry, positions.get(row.entry.path) ?? index, ancestorIndex)
    ) : (
      <button
        type="button"
        className="sftp-group"
        aria-expanded={!row.group.collapsed}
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
              collapsedGroups: row.group.collapsed
                ? state.collapsedGroups.filter((key) => key !== row.group.key)
                : [...state.collapsedGroups, row.group.key],
            },
          )
        }
      >
        <ChevronRight size={12} className={!row.group.collapsed ? "is-expanded" : undefined} />
        <span>{groupLabel(row.group.key)}</span>
        <span className="sftp-group__count">{row.group.entries.length}</span>
      </button>
    );

  function renderBrowser() {
    return (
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
            background && background === state.listing && "is-drop",
          )}
        >
          {columnView
            ? state.ancestors.map((listing, columnIndex) => (
                <div className="sftp-miller__column" key={listing.path}>
                  <div className="sftp-miller__heading" title={listing.path}>
                    {listing.path}
                  </div>
                  <div
                    className={cn("sftp-pane__body", background === listing && "is-drop")}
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
                    {...drop.handlers}
                  >
                    <FileTypeSelect
                      focusKey={`file:${id}:column:${columnIndex}:type`}
                      onText={(text, at) => {
                        activateColumn(id, columnIndex);
                        selectByText(id, text, at);
                      }}
                    />
                    <VirtualList
                      pinnedKeys={pinnedKeys}
                      rows={columnRows[columnIndex] ?? []}
                      rowHeight={SFTP_ROW_HEIGHT}
                      renderRow={(row) =>
                        renderRow(row.entry, positions.get(row.entry.path) ?? 0, columnIndex)
                      }
                    />
                  </div>
                  {renderDropZones(listing)}
                </div>
              ))
            : null}
          <div
            className={cn(
              "sftp-pane__scroll",
              columnView && "sftp-miller__column",
              background && background === state.listing && "is-drop",
            )}
            key="current"
          >
            {columnView ? (
              <div className="sftp-miller__heading" title={state.listing?.path}>
                {state.listing?.path}
              </div>
            ) : (
              <SftpColumns id={id} model={pageModel} />
            )}

            <div
              data-panel-scroll={`file:${id}:body`}
              data-panel-focus={`file:${id}:body`}
              ref={(element) => {
                bodiesRef.current[id] = element;
              }}
              className={cn(
                "sftp-pane__body",
                background && background === state.listing && "is-drop",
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
                primary ? `${instanceId}-${id}-row-${primaryIndex}` : undefined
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
              {...drop.handlers}
            >
              <FileTypeSelect
                focusKey={`file:${id}:type`}
                onText={(text, at) => selectByText(id, text, at)}
              />
              {state.error ? <p className="sftp-pane__error">{state.error}</p> : null}
              {!state.busy && state.listing && fileView.total === 0 && !creating ? (
                <p className="sftp-pane__empty">
                  {t(state.filter || state.filterKind !== "all" ? "sftp.noMatches" : "sftp.empty")}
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
                        bodiesRef.current[id]?.focus({ preventScroll: true });
                      }
                    }}
                  />
                </div>
              ) : null}

              <VirtualList
                rows={rows}
                pinnedKeys={pinnedKeys}
                rowHeight={SFTP_ROW_HEIGHT}
                renderRow={(row, index) => renderVirtualRow(row, index)}
              />
            </div>
            {columnView ? renderDropZones(state.listing) : null}
          </div>
          {!columnView ? renderDropZones(state.listing) : null}
        </div>
      </FileBrowserSurface>
    );
  }

  return (
    <section
      key={id}
      className={cn("sftp-pane", active === id && "is-active")}
      data-pane={id}
      style={
        {
          "--sftp-columns": grid,
          "--sftp-group-height": `${SFTP_GROUP_HEIGHT}px`,
          "--sftp-min-width": minimum,
          "--sftp-row-height": `${SFTP_ROW_HEIGHT}px`,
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
      <SftpPaneToolbar id={id} model={pageModel} selection={selection} mutations={mutations} />
      <div className="sftp-pane__content">
        {view.filesTreeOpen && state.listing?.path ? (
          <DirectoryTree
            key={sourceKey(source)}
            id={id}
            pane={model}
            listing={state.listing}
            collator={collator}
            readBranch={pageModel.readBranch}
            patch={patch}
            navigate={(path) => navigate(id, path)}
            exit={() => bodiesRef.current[id]?.focus({ preventScroll: true })}
          />
        ) : null}
        <div className="sftp-pane__listing">{renderBrowser()}</div>
      </div>
      <footer className="sftp-pane__foot" data-drop-effect={target?.effect}>
        <span className="sftp-pane__status" role="status" aria-live="polite" aria-atomic="true">
          {target ? (
            <>
              <DropIcon size={13} aria-hidden="true" />
              <span>
                {t(
                  target.effect === "none"
                    ? "sftp.dropBlocked"
                    : target.effect === "move"
                      ? "sftp.dropMove"
                      : "sftp.dropCopy",
                )}{" "}
              </span>
              <span className="sftp-drop-path">
                <bdi dir="ltr">{target.path}</bdi>
              </span>
            </>
          ) : state.busy ? (
            t("sftp.loading")
          ) : state.listing ? (
            t("sftp.itemCount", { count: fileView.total })
          ) : (
            "—"
          )}
        </span>
        {target ? null : selectedCount > 1 ? (
          <span className="sftp-pane__selection">
            {t("sftp.selectedCount", { count: selectedCount })}
          </span>
        ) : primary ? (
          <span className="sftp-pane__selection">{primary.name}</span>
        ) : null}
      </footer>
    </section>
  );
}

import { SftpColumns } from "./SftpColumns";
