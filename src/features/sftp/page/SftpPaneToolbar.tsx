import { FileHistoryButton } from "./FileHistoryButton";
import { IconButton } from "@/components/ui/form/Button";
import { SearchField } from "@/components/ui/form/SearchField";
import { Select } from "@/components/ui/form/Select";
import { parentOf } from "@/lib/files/dnd";
import { sourceKey } from "@/lib/files/fs";
import { pathForEditing } from "@/lib/files/navigation";
import { FILE_COLUMNS, type FileKindFilter } from "@/lib/files/view";
import { FILE_SEARCH_FIELDS } from "@/lib/search/definitions";
import { clearFilePaneDrag, FILE_PANE_MIME } from "@/lib/session/drag/filePaneDrag";
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Eye,
  FilePlus,
  FolderPlus,
  FolderTree,
  GripVertical,
  PanelRightOpen,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import { FilePathBar } from "../components/FilePathBar";
import { FileViewMenu } from "../components/FileViewMenu";
import { other, transferKey } from "./model";
import type { SftpPaneProps } from "./SftpPane";
export function SftpPaneToolbar({ id, model: pageModel, selection, mutations }: SftpPaneProps) {
  const {
    beginFilePaneDrag,
    bodies,
    directoryFavorites,
    fs,
    initialized,
    keyForSource,
    panes,
    panesRef,
    patch,
    renderedEntries,
    services,
    setRemotePane,
    single,
    sourceOptions,
    t,
    updateView,
  } = pageModel;
  const { navigate, navigateToDirectory, travel, focusFilter } = selection;
  const {
    chooseSource,
    filePaneOptions,
    previewEntry,
    refreshPane,
    retainOtherPane,
    startCreate,
    transferSelected,
  } = mutations;

  const model = panes[id];
  const { state, source, view } = model;
  const { selected } = renderedEntries[id];
  const selectedCount = selected.length;
  const previewTarget = selectedCount === 1 && !selected[0]?.isDir ? selected[0] : undefined;
  const draft = state.draft ?? pathForEditing(state.listing?.path ?? "", source);
  const sessionId = source.kind === "remote" ? source.sessionId : null;
  const favorites =
    sessionId !== null && Object.hasOwn(directoryFavorites, sessionId)
      ? {
          paths: directoryFavorites[sessionId]!,
          currentDirectoryAvailable: initialized && !state.busy && !state.error && !!state.listing,
          navigate: (path: string) => {
            if (sourceKey(panesRef.current[id].source) === sourceKey(source))
              navigateToDirectory(id, path);
          },
          async setSaved(path: string, saved: boolean) {
            const current = panesRef.current[id];
            if (
              sourceKey(current.source) !== sourceKey(source) ||
              (saved &&
                (current.state.busy || current.state.error || current.state.listing?.path !== path))
            )
              throw new Error("sftp.favoriteSaveFailed");
            await services.setDirectoryFavorite(sessionId, path, saved);
          },
        }
      : undefined;
  return (
    <>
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
                !state.listing || state.busy || parentOf(state.listing.path) === state.listing.path
              }
              onClick={() => state.listing && navigate(id, parentOf(state.listing.path))}
            >
              <ArrowUp size={13} />
            </IconButton>
            <FileHistoryButton
              key={keyForSource(source)}
              fs={fs}
              source={source}
              refresh={() => mutations.refreshSource(source)}
              disabled={state.busy}
            />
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
                data-tour="transfer"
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
                    filesTreeOpen: false,
                    filesColumns: [...FILE_COLUMNS],
                    filesColumnWidths: {},
                  },
                  {
                    filter: "",
                    filterKind: "all",
                    filterOpen: false,
                    collapsedGroups: [],
                    tree: undefined,
                  },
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

      <div className="sftp-pane__location">
        <IconButton
          label={t("sftp.directoryTree")}
          size="sm"
          active={!!view.filesTreeOpen}
          aria-expanded={!!view.filesTreeOpen}
          disabled={!state.listing}
          data-panel-focus={`file:${id}:tree-toggle`}
          onClick={(event) => {
            const button = event.currentTarget;
            updateView(
              id,
              { filesTreeOpen: !view.filesTreeOpen },
              {
                tree: undefined,
                revealedPaths: state.revealedPaths,
              },
            );
            if (!view.filesTreeOpen)
              requestAnimationFrame(() => {
                if (button.ownerDocument.activeElement === button)
                  button.closest(".sftp-pane")?.querySelector<HTMLElement>(".sftp-tree")?.focus();
              });
          }}
        >
          <FolderTree size={14} />
        </IconButton>
        <FilePathBar
          list={fs.list}
          captureKey={`file:${id}`}
          preserveDraftOnBlur={services.preserveDraftOnBlur}
          key={sourceKey(source)}
          source={source}
          path={state.listing?.path ?? ""}
          draft={draft}
          editing={state.pathEditing}
          busy={state.busy}
          view={view}
          history={state.history}
          favorites={favorites}
          onDraft={(value) => patch(id, { draft: value })}
          onEditing={(editing) =>
            patch(id, { pathEditing: editing, ...(!editing ? { draft: null } : {}) })
          }
          onFinishEditing={() => bodies.current[id]?.focus({ preventScroll: true })}
          onNavigate={(path) => navigate(id, path)}
        />
      </div>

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
            fields={FILE_SEARCH_FIELDS}
            placeholder={t("sftp.filterPlaceholder")}
            spellCheck={false}
            value={state.filter}
            onChange={(value) => updateView(id, {}, { filter: value })}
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
    </>
  );
}
