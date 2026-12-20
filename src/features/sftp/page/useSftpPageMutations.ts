import { presentError } from "@/lib/api/errors";
import type { FileEntry, FsSource } from "@/lib/api/types";
import { parentOf, sameSource, validName } from "@/lib/files/dnd";
import { toast } from "@/store/ui/toasts";
import { type FilePaneOptions } from "@/store/workspace";

import { LOCAL_SOURCE } from "@/lib/files/fs";
import { pathForEditing } from "@/lib/files/navigation";
import { EMPTY, joinIn, other, type PaneId } from "./model";
import type { useSftpPageModel } from "./useSftpPageModel";
import type { useSftpPageSelection } from "./useSftpPageSelection";

export function useSftpPageMutations(
  model: ReturnType<typeof useSftpPageModel>,
  selection: ReturnType<typeof useSftpPageSelection>,
) {
  const {
    bodies,
    clip,
    confirm,
    copyText,
    discoverMountedFileActions,
    fileMenuCommands,
    fs,
    instanceId,
    invalidate,
    load,
    mutations,
    nativeDropRef,
    openEditor,
    openMenu,
    pageRef,
    panesRef,
    patch,
    preferencesFor,
    requested,
    reveal,
    revealMountedFile,
    runFileMenuCommand,
    sameFilesystem,
    services,
    sessionId,
    sessions,
    setActive,
    setClip,
    setPanes,
    t,
    single,
    tabId,
    typeSelectStateRef,
    updateView,
    visibleEntries,
    visiblePaneIds,
    watchCutCompletion,
  } = model;
  const {
    activateColumn,
    navigate,
    previewBrowser,
    primaryEntry,
    selectAt,
    selectByText,
    selectEntry,
    selectedEntries,
    travel,
    focusFilter,
  } = selection;

  const {
    refreshSource,
    clipSelection,
    pasteInto,
    transferSelected,
    approveTargets,
    handleDrop,
    runBatch,
    startTransfer,
  } = useSftpTransferActions({
    fs,
    watchCutCompletion,
    invalidate,
    services,
    instanceId,
    visiblePaneIds,
    sameFilesystem,
    panesRef,
    load,
    requested,
    confirm,
    t,
    selectedEntries,
    setClip,
    clip,
    nativeDropRef,
    pageRef,
  });

  const startRename = (id: PaneId, entry: FileEntry) => {
    if (panesRef.current[id].state.busy) return;
    patch(id, {
      selectedPaths: [entry.path],
      anchor: entry.path,
      cursor: entry.path,
      creating: null,
      error: null,
      renaming: { path: entry.path, value: entry.name },
    });
    reveal(id, entry.path, true);
  };

  const commitRename = async (id: PaneId) => {
    const state = panesRef.current[id].state;
    const source = panesRef.current[id].source;
    const renaming = state.renaming;
    if (!renaming || mutations.current.has(id)) {
      return;
    }
    const name = renaming.value.trim();
    const entry = state.listing?.entries.find((item) => item.path === renaming.path);
    if (!entry || !name || name === entry.name) {
      patch(id, { renaming: null });
      bodies.current[id]?.focus({ preventScroll: true });
      return;
    }
    if (!validName(name, source, state.listing?.path ?? "")) {
      patch(id, { error: t("sftp.invalidName") });
      return;
    }
    if (state.listing?.entries.some((item) => item.name === name && item.path !== entry.path)) {
      patch(id, { error: t("sftp.alreadyExists") });
      return;
    }
    const target = joinIn(source, parentOf(entry.path), name);
    mutations.current.add(id);
    patch(id, { busy: true });
    try {
      await fs.rename(source, entry.path, target);
      if (
        sameSource(source, panesRef.current[id].source) &&
        panesRef.current[id].state.listing?.path === state.listing?.path &&
        requested.current[id].path === state.listing?.path
      )
        patch(id, {
          renaming: null,
          revealedPaths: [...panesRef.current[id].state.revealedPaths, target],
        });
      await refreshSource(source);
      if (
        !sameSource(source, panesRef.current[id].source) ||
        panesRef.current[id].state.listing?.path !== state.listing?.path ||
        requested.current[id].path !== state.listing?.path
      )
        return;
      patch(id, { selectedPaths: [target], cursor: target, anchor: target });
      reveal(id, target);
      bodies.current[id]?.focus({ preventScroll: true });
    } catch (error) {
      if (
        sameSource(source, panesRef.current[id].source) &&
        panesRef.current[id].state.listing?.path === state.listing?.path &&
        requested.current[id].path === state.listing?.path
      )
        patch(id, { error: presentError(error), busy: false });
    } finally {
      mutations.current.delete(id);
    }
  };

  const startCreate = (id: PaneId, kind: "file" | "folder") => {
    if (!panesRef.current[id].state.listing || panesRef.current[id].state.busy) return;
    patch(id, { creating: { kind, value: "" }, renaming: null, error: null });
    reveal(id, undefined, true);
  };

  const commitCreate = async (id: PaneId) => {
    const state = panesRef.current[id].state;
    const source = panesRef.current[id].source;
    const creating = state.creating;
    const directory = state.listing?.path;
    if (!creating || !directory || mutations.current.has(id)) {
      return;
    }
    const name = creating.value.trim();
    if (!name) {
      patch(id, { creating: null });
      bodies.current[id]?.focus({ preventScroll: true });
      return;
    }
    if (!validName(name, source, directory)) {
      patch(id, { error: t("sftp.invalidName") });
      return;
    }
    if (state.listing?.entries.some((item) => item.name === name)) {
      patch(id, { error: t("sftp.alreadyExists") });
      return;
    }
    const target = joinIn(source, directory, name);
    mutations.current.add(id);
    patch(id, { busy: true });
    try {
      if (creating.kind === "folder") {
        await fs.mkdir(source, target);
      } else {
        await fs.createFile(source, target);
      }
      if (
        sameSource(source, panesRef.current[id].source) &&
        panesRef.current[id].state.listing?.path === directory &&
        requested.current[id].path === directory
      )
        patch(id, {
          creating: null,
          revealedPaths: [...panesRef.current[id].state.revealedPaths, target],
        });
      await refreshSource(source);
      if (
        !sameSource(source, panesRef.current[id].source) ||
        panesRef.current[id].state.listing?.path !== directory ||
        requested.current[id].path !== directory
      )
        return;
      patch(id, { selectedPaths: [target], cursor: target, anchor: target });
      reveal(id, target);
      bodies.current[id]?.focus({ preventScroll: true });
    } catch (error) {
      if (
        sameSource(source, panesRef.current[id].source) &&
        panesRef.current[id].state.listing?.path === directory &&
        requested.current[id].path === directory
      )
        patch(id, { error: presentError(error), busy: false });
    } finally {
      mutations.current.delete(id);
    }
  };

  const removeSelection = (id: PaneId, permanent = false) => {
    const source = panesRef.current[id].source;
    const entries = selectedEntries(id);
    if (entries.length === 0) {
      return;
    }
    const single = entries.length === 1 ? entries[0] : null;
    confirm({
      title: t(permanent ? "sftp.permanentDelete" : "sftp.deleteTitle"),
      body: permanent
        ? t("sftp.permanentDeleteHint", { count: entries.length })
        : single
          ? t("sftp.deleteBody", { name: single.name })
          : t("sftp.deleteManyBody", { count: entries.length }),
      confirmLabel: t(permanent ? "sftp.permanentDelete" : "common.delete"),
      danger: true,
      onConfirm: async () => {
        try {
          for (const entry of entries) {
            if (permanent) await fs.remove(source, entry.path, entry.isDir, true);
            else await fs.remove(source, entry.path, entry.isDir);
          }
        } catch (error) {
          toast(presentError(error), "error");
        } finally {
          await refreshSource(source);
        }
      },
    });
  };

  const applyEntry = (id: PaneId, entry: FileEntry) => {
    const source = panesRef.current[id].source;
    const kind = services.previewKind(entry.path);
    if (kind !== "text") {
      previewEntry(id, entry);
      return;
    }
    if (source.kind === "local") {
      services.workspace.openLocalEditor(entry.path);
      return;
    }
    const target = sessions.find((item) => item.id === source.sessionId);
    if (target) {
      openEditor(target, entry.path);
    }
  };

  const copyPath = (id: PaneId, entry: FileEntry) => {
    copyText(pathForEditing(entry.path, panesRef.current[id].source));
  };

  const previewEntry = (id: PaneId, entry: FileEntry) => {
    if (!entry.isDir) services.preview(entry.path, panesRef.current[id].source, previewBrowser(id));
  };

  const toggleHidden = (id: PaneId) =>
    updateView(id, { filesShowHidden: !panesRef.current[id].view.filesShowHidden });

  const { onKeyDown, openEntryMenu } = useSftpEntryActions({
    panesRef,
    patch,
    t,
    navigate,
    previewEntry,
    applyEntry,
    fs,
    services,
    fileMenuCommands,
    runFileMenuCommand,
    clipSelection,
    clip,
    sameFilesystem,
    pasteInto,
    transferSelected,
    startRename,
    copyPath,
    removeSelection,
    startCreate,
    load,
    openMenu,
    bodies,
    discoverMountedFileActions,
    revealMountedFile,
    pageRef,
    primaryEntry,
    selectedEntries,
    setActive,
    activateColumn,
    selectEntry,
    focusFilter,
    toggleHidden,
    travel,
    requested,
    visibleEntries,
    selectAt,
    typeSelectStateRef,
    selectByText,
  });

  const chooseSource = (id: PaneId, value: string) => {
    const source: FsSource =
      value === "local"
        ? LOCAL_SOURCE
        : { kind: "remote", sessionId: value.slice("remote:".length) };
    const next = {
      ...panesRef.current,
      [id]: { source, state: EMPTY, view: preferencesFor(id, source) },
    };
    panesRef.current = next;
    setPanes(next);
    void load(id, null, source);
    if (tabId && (single || source.kind === "remote")) {
      const title =
        source.kind === "local"
          ? t("sftp.thisComputer")
          : (services.getState().sessions.find((item) => item.id === source.sessionId)?.title ??
            t("sftp.remote"));
      if (single) {
        const remote =
          source.kind === "remote"
            ? services.getState().sessions.find((item) => item.id === source.sessionId)
            : undefined;
        services.workspace.retainFilePane(
          tabId,
          {
            source,
            path: null,
            ownerSessionId: sessionId,
            remoteIdentity: remote ? { hostId: remote.hostId, address: remote.address } : undefined,
          },
          title,
        );
      } else {
        services.workspace.renameTab(tabId, title);
      }
    }
    setActive(id);
  };

  const refreshPane = (id: PaneId) => {
    void load(id, requested.current[id].path);
  };

  const filePaneOptions = (id: PaneId): { pane: FilePaneOptions; title: string } => {
    const model = panesRef.current[id];
    const source = model.source;
    return {
      pane: {
        source,
        path: model.state.listing?.path ?? requested.current[id].path,
        ownerSessionId: sessionId,
        view: model.view,
        ...(source.kind === "remote"
          ? (() => {
              const remote = services
                .getState()
                .sessions.find((item) => item.id === source.sessionId);
              return remote
                ? { remoteIdentity: { hostId: remote.hostId, address: remote.address } }
                : {};
            })()
          : {}),
      },
      title:
        source.kind === "local"
          ? t("sftp.thisComputer")
          : (services.getState().sessions.find((item) => item.id === source.sessionId)?.title ??
            t("sftp.remote")),
    };
  };

  const retainOtherPane = (id: PaneId) => {
    if (!tabId) return;
    const remaining = filePaneOptions(other(id));
    services.workspace.retainFilePane(tabId, remaining.pane, remaining.title);
  };

  return {
    applyEntry,
    approveTargets,
    chooseSource,
    clipSelection,
    commitCreate,
    commitRename,
    copyPath,
    filePaneOptions,
    handleDrop,
    onKeyDown,
    openEntryMenu,
    pasteInto,
    previewEntry,
    refreshPane,
    refreshSource,
    removeSelection,
    retainOtherPane,
    runBatch,
    startCreate,
    startRename,
    startTransfer,
    toggleHidden,
    transferSelected,
  };
}

import { useSftpTransferActions } from "./useSftpTransferActions";

import { useSftpEntryActions } from "./useSftpEntryActions";
