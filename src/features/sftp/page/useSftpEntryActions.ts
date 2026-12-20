import { presentError } from "@/lib/api/errors";
import type { FileEntry } from "@/lib/api/types";
import { canPaste, parentOf } from "@/lib/files/dnd";
import { isTextTarget } from "@/lib/keyboard/registry";
import { useContextMenu } from "@/store/ui/contextMenu";
import { toast } from "@/store/ui/toasts";
import { useEffect, useRef } from "react";

import { other, transferKey, type PaneId } from "./model";
import type { useSftpPageModel } from "./useSftpPageModel";
import type { useSftpPageSelection } from "./useSftpPageSelection";

export function useSftpEntryActions({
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
}: {
  panesRef: ReturnType<typeof useSftpPageModel>["panesRef"];
  patch: ReturnType<typeof useSftpPageModel>["patch"];
  t: ReturnType<typeof useSftpPageModel>["t"];
  navigate: ReturnType<typeof useSftpPageSelection>["navigate"];
  previewEntry: (id: PaneId, entry: FileEntry) => void;
  applyEntry: (id: PaneId, entry: FileEntry) => void;
  fs: ReturnType<typeof useSftpPageModel>["fs"];
  services: ReturnType<typeof useSftpPageModel>["services"];
  fileMenuCommands: ReturnType<typeof useSftpPageModel>["fileMenuCommands"];
  runFileMenuCommand: ReturnType<typeof useSftpPageModel>["runFileMenuCommand"];
  clipSelection: (id: PaneId, action: "cut" | "copy") => void;
  clip: ReturnType<typeof useSftpPageModel>["clip"];
  sameFilesystem: ReturnType<typeof useSftpPageModel>["sameFilesystem"];
  pasteInto: (id: PaneId, directory: string) => void;
  transferSelected: (id: PaneId) => void;
  startRename: (id: PaneId, entry: FileEntry) => void;
  copyPath: (id: PaneId, entry: FileEntry) => void;
  removeSelection: (id: PaneId, permanent?: boolean) => void;
  startCreate: (id: PaneId, kind: "file" | "folder") => void;
  load: ReturnType<typeof useSftpPageModel>["load"];
  openMenu: ReturnType<typeof useSftpPageModel>["openMenu"];
  bodies: ReturnType<typeof useSftpPageModel>["bodies"];
  discoverMountedFileActions: ReturnType<typeof useSftpPageModel>["discoverMountedFileActions"];
  revealMountedFile: ReturnType<typeof useSftpPageModel>["revealMountedFile"];
  pageRef: ReturnType<typeof useSftpPageModel>["pageRef"];
  primaryEntry: ReturnType<typeof useSftpPageSelection>["primaryEntry"];
  selectedEntries: ReturnType<typeof useSftpPageSelection>["selectedEntries"];
  setActive: ReturnType<typeof useSftpPageModel>["setActive"];
  activateColumn: ReturnType<typeof useSftpPageSelection>["activateColumn"];
  selectEntry: ReturnType<typeof useSftpPageSelection>["selectEntry"];
  focusFilter: ReturnType<typeof useSftpPageSelection>["focusFilter"];
  toggleHidden: (id: PaneId) => void;
  travel: ReturnType<typeof useSftpPageSelection>["travel"];
  requested: ReturnType<typeof useSftpPageModel>["requested"];
  visibleEntries: ReturnType<typeof useSftpPageModel>["visibleEntries"];
  selectAt: ReturnType<typeof useSftpPageSelection>["selectAt"];
  typeSelectStateRef: ReturnType<typeof useSftpPageModel>["typeSelectStateRef"];
  selectByText: ReturnType<typeof useSftpPageSelection>["selectByText"];
}) {
  const historyBusy = useRef(false);
  const historyAction = async (id: PaneId, redo = false) => {
    if (historyBusy.current || panesRef.current[id].state.busy) return;
    const source = panesRef.current[id].source;
    historyBusy.current = true;
    try {
      const rows = await fs.history(source);
      const entry = rows.find((row) =>
        redo ? row.canRedo : (row.canUndo ?? (!row.pending && row.applied !== false)),
      );
      if (entry) await fs.undo(source, entry.id, redo);
    } catch (error) {
      toast(presentError(error), "error");
    } finally {
      historyBusy.current = false;
      const current = panesRef.current[id];
      if (
        current.source.kind === source.kind &&
        (source.kind === "local" ||
          (current.source.kind === "remote" && current.source.sessionId === source.sessionId))
      )
        await load(id, current.state.listing?.path);
    }
  };
  const openEntryMenu = (event: React.MouseEvent, id: PaneId, entry: FileEntry | null) => {
    event.preventDefault();
    event.stopPropagation();
    if (panesRef.current[id].state.busy) return;
    const source = panesRef.current[id].source;
    const directory = panesRef.current[id].state.listing?.path ?? "";
    const items: Array<{
      label: string;
      disabled?: boolean;
      danger?: boolean;
      separatorBefore?: boolean;
      onSelect: () => void;
    }> = [];

    if (entry) {
      if (!panesRef.current[id].state.selectedPaths.includes(entry.path)) {
        patch(id, { selectedPaths: [entry.path], anchor: entry.path, cursor: entry.path });
      } else patch(id, { cursor: entry.path });
      if (entry.isDir) {
        items.push({ label: t("sftp.open"), onSelect: () => navigate(id, entry.path) });
      } else {
        items.push({ label: t("sftp.preview"), onSelect: () => previewEntry(id, entry) });
        items.push({ label: t("sftp.open"), onSelect: () => applyEntry(id, entry) });
        if (source.kind === "local")
          items.push({
            label: t("sftp.openWith"),
            onSelect: () =>
              void fs
                .openLocal(entry.path)
                .catch((error: unknown) => toast(presentError(error), "error")),
          });
      }
      if (source.kind === "local") {
        items.push({
          label: t("sftp.revealNative"),
          onSelect: () =>
            void services
              .revealLocalPath(entry.path)
              .catch((error: unknown) => toast(presentError(error), "error")),
        });
        if (entry.isDir)
          items.push({
            label: t("sftp.openFolderNative"),
            onSelect: () =>
              void fs
                .openLocal(entry.path)
                .catch((error: unknown) => toast(presentError(error), "error")),
          });
      }
      for (const contribution of fileMenuCommands(source, entry)) {
        items.push({
          label: `${contribution.pluginName}: ${contribution.title}`,
          separatorBefore: contribution.first,
          onSelect: () => void runFileMenuCommand(contribution, source, entry),
        });
      }
      items.push({
        label: t("sftp.cut"),
        separatorBefore: true,
        onSelect: () => clipSelection(id, "cut"),
      });
      items.push({ label: t("sftp.copy"), onSelect: () => clipSelection(id, "copy") });
      items.push({
        label: t("sftp.paste"),
        disabled: !canPaste(clip, source, entry.isDir ? entry.path : directory, sameFilesystem),
        onSelect: () => pasteInto(id, entry.isDir ? entry.path : directory),
      });
      items.push({
        label: t(transferKey(source, panesRef.current[other(id)].source)),
        onSelect: () => transferSelected(id),
      });
      items.push({
        label: t("sftp.rename"),
        separatorBefore: true,
        onSelect: () => startRename(id, entry),
      });
      items.push({ label: t("sftp.copyPath"), onSelect: () => copyPath(id, entry) });
      items.push({
        label: t("common.delete"),
        separatorBefore: true,
        danger: true,
        onSelect: () => removeSelection(id),
      });
    } else {
      if (source.kind === "local" && directory)
        items.push({
          label: t("sftp.openFolderNative"),
          onSelect: () =>
            void fs
              .openLocal(directory)
              .catch((error: unknown) => toast(presentError(error), "error")),
        });
      items.push({ label: t("sftp.newFile"), onSelect: () => startCreate(id, "file") });
      items.push({ label: t("sftp.newFolder"), onSelect: () => startCreate(id, "folder") });
      items.push({
        label: t("sftp.paste"),
        separatorBefore: true,
        disabled: !canPaste(clip, source, directory, sameFilesystem),
        onSelect: () => pasteInto(id, directory),
      });
      items.push({
        label: t("sftp.refresh"),
        separatorBefore: true,
        onSelect: () => void load(id, directory),
      });
    }
    if (entry)
      items.push({
        label: t("sftp.permanentDelete"),
        danger: true,
        onSelect: () => removeSelection(id, true),
      });
    items.push({
      label: t("common.undo"),
      separatorBefore: true,
      onSelect: () => void historyAction(id),
    });
    items.push({ label: t("editor.redo"), onSelect: () => void historyAction(id, true) });
    openMenu(event.clientX, event.clientY, items, bodies.current[id]);
    if (entry && source.kind === "remote") {
      let opened = useContextMenu.getState().menu;
      let added = false;
      void discoverMountedFileActions(source.sessionId, entry.path, (action) => {
        if (!opened || useContextMenu.getState().menu !== opened) return;
        const item = {
          label: `${t("sftp.revealNative")} · ${action.pluginName}`,
          separatorBefore: !added,
          onSelect: () => void revealMountedFile(action, source.sessionId, entry.path),
        };
        opened = { ...opened, items: [...opened.items, item] };
        added = true;
        useContextMenu.setState({ menu: opened });
      });
    }
  };

  useEffect(() => {
    if (!pageRef.current) return;
    return services.bindShortcuts(pageRef.current, (event) => {
      if (!(event.target instanceof Element)) return [];
      const pane = event.target.closest<HTMLElement>(".sftp-pane");
      const id = pane?.dataset.pane as PaneId | undefined;
      if (!id || !pageRef.current?.contains(pane)) return [];
      // Tree focus must never dispatch file actions against an unrelated list selection.
      const tree = !!event.target.closest('[role="tree"]');
      const state = panesRef.current[id].state;
      const columnPath = event.target.closest<HTMLElement>(".sftp-pane__body")?.dataset.columnPath;
      const ancestorIndex = state.ancestors.findIndex((listing) => listing.path === columnPath);
      const ancestor = state.ancestors[ancestorIndex];
      const branch =
        ancestorIndex >= 0
          ? (state.ancestors[ancestorIndex + 1] ?? state.listing)?.path
          : undefined;
      const primary = ancestor
        ? (ancestor.entries.find((entry) => entry.path === branch) ?? null)
        : primaryEntry(id);
      const selected = ancestor ? (primary ? [primary] : []) : selectedEntries(id);
      const control = !!event.target.closest("button, a, [role=separator], [role=combobox]");
      const text =
        isTextTarget(event.target) && !event.target.classList.contains("sftp-type-select");
      // Modified file commands remain available after toolbar clicks. Bare keys
      // belong to the focused control (Enter/Space activate, arrows navigate).
      if (
        control &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !/^F\d{1,2}$/.test(event.key)
      )
        return [];
      const actions = [
        "filter",
        "path",
        ...(!text
          ? [
              "hidden",
              "back",
              "forward",
              "refresh",
              ...(!tree && !state.busy && state.listing
                ? [
                    "undo",
                    "redo",
                    "parent",
                    "selectAll",
                    "paste",
                    "newFile",
                    "newFolder",
                    ...(selected.length ? ["copy", "cut", "delete", "forceDelete"] : []),
                    ...(selected.length === 1 ? ["rename"] : []),
                    ...(primary ? ["open", "preview"] : []),
                  ]
                : []),
            ]
          : []),
      ];
      return services.shortcutCandidates(
        event,
        actions.map((action) => `files.${action}`),
        (command) => {
          const action = command.slice(6);
          setActive(id);
          if (ancestor && action !== "filter" && action !== "path") {
            activateColumn(id, ancestorIndex);
            if (primary) selectEntry(id, primary, "single");
          }
          if (action === "filter") {
            setActive(id);
            focusFilter(id);
          } else if (action === "path") {
            setActive(id);
            if (!state.pathEditing) patch(id, { pathEditing: true });
            else {
              const input = pane?.querySelector<HTMLInputElement>(".sftp-pane__path input");
              input?.focus();
              input?.select();
            }
          } else if (action === "hidden") toggleHidden(id);
          else if (action === "back" || action === "forward")
            travel(id, action === "back" ? -1 : 1);
          else if (action === "refresh") void load(id, requested.current[id].path);
          else if (action === "parent" && state.listing)
            navigate(id, parentOf(ancestor?.path ?? state.listing.path));
          else if (action === "selectAll") {
            const entries = visibleEntries(id);
            patch(id, {
              selectedPaths: entries.map((item) => item.path),
              anchor: entries[0]?.path ?? null,
              cursor: entries[entries.length - 1]?.path ?? null,
            });
          } else if (action === "copy" || action === "cut") clipSelection(id, action);
          else if (action === "paste") pasteInto(id, ancestor?.path ?? state.listing?.path ?? "");
          else if (action === "newFile" || action === "newFolder")
            startCreate(id, action === "newFile" ? "file" : "folder");
          else if (action === "preview" && primary) previewEntry(id, primary);
          else if (action === "open" && primary) {
            if (primary.isDir) navigate(id, primary.path);
            else applyEntry(id, primary);
          } else if (action === "rename") startRename(id, selected[0]!);
          else if (action === "delete") removeSelection(id);
          else if (action === "forceDelete") removeSelection(id, true);
          else if (action === "undo" || action === "redo")
            void historyAction(id, action === "redo");
          else return false;
          return true;
        },
      );
    });
  });

  const onKeyDown = (event: React.KeyboardEvent, id: PaneId) => {
    if (
      (isTextTarget(event.target) &&
        !(event.target as HTMLElement).classList.contains("sftp-type-select")) ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229
    )
      return;
    const state = panesRef.current[id].state;
    const entries = visibleEntries(id);
    const primary = primaryEntry(id);
    const index = primary ? entries.findIndex((item) => item.path === primary.path) : -1;
    if (state.busy || event.ctrlKey || event.metaKey || event.altKey) return;
    if (
      panesRef.current[id].view.filesLayout === "columns" &&
      event.key === "ArrowRight" &&
      primary?.isDir
    ) {
      event.preventDefault();
      event.stopPropagation();
      navigate(id, primary.path);
    } else if (
      panesRef.current[id].view.filesLayout === "columns" &&
      event.key === "ArrowLeft" &&
      state.ancestors.length
    ) {
      event.preventDefault();
      event.stopPropagation();
      const parent = state.ancestors[state.ancestors.length - 1]!;
      const folder = parent.entries.find((entry) => entry.path === state.listing?.path);
      activateColumn(id, state.ancestors.length - 1);
      if (folder) selectEntry(id, folder, "single");
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      selectAt(id, Math.min(entries.length - 1, index + 1), event.shiftKey);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      selectAt(id, Math.max(0, index - 1), event.shiftKey);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      selectAt(id, event.key === "Home" ? 0 : entries.length - 1, event.shiftKey);
    } else if (event.key === "Escape") {
      delete typeSelectStateRef.current[id];
      patch(id, { creating: null, renaming: null, selectedPaths: [], anchor: null, cursor: null });
    } else if (
      event.key.length === 1 &&
      !(event.target as HTMLElement).classList.contains("sftp-type-select")
    ) {
      event.preventDefault();
      selectByText(id, event.key, event.timeStamp);
    }
  };
  return { onKeyDown, openEntryMenu };
}
