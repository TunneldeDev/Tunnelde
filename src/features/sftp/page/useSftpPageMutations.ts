import { useEffect } from "react";
import type { FileEntry, FsSource } from "@/lib/api/types";
import { isIpcError } from "@/lib/api/types";
import { presentError } from "@/lib/api/errors";
import { isTextTarget } from "@/lib/keyboard/registry";
import {
  canPaste,
  parentOf,
  planPaste,
  resolveDrop,
  sameSource,
  validName,
  type DragPayload,
  type PasteClip,
} from "@/lib/files/dnd";
import { type FilePaneOptions } from "@/store/workspace";
import { toast } from "@/store/toasts";
import { runBackgroundTask } from "@/lib/tasks/background";
import { useContextMenu } from "@/store/contextMenu";

import type { useSftpPageModel } from "./useSftpPageModel";
import type { useSftpPageSelection } from "./useSftpPageSelection";
import { EMPTY, joinIn, other, transferKey, type PaneId } from "./model";
import { LOCAL_SOURCE } from "@/lib/files/fs";
import { pathForEditing } from "@/lib/files/navigation";

export function useSftpPageMutations(
  model: ReturnType<typeof useSftpPageModel>,
  selection: ReturnType<typeof useSftpPageSelection>,
) {
  const {
    bodies,
    cache,
    clip,
    confirm,
    copyText,
    discoverMountedFileActions,
    fileMenuCommands,
    fs,
    instanceId,
    load,
    mutations,
    nativeDropRef,
    openEditor,
    openMenu,
    pageRef,
    panesRef,
    patch,
    preferencesFor,
    preloader,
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

  const startTransfer = async (
    from: FsSource,
    fromPath: string,
    to: FsSource,
    toPath: string,
    move: boolean,
    onDone?: () => void,
    overwrite = false,
    isRelevant?: () => boolean,
  ) => {
    try {
      const transferId = await fs.transfer(from, fromPath, to, toPath, move, overwrite);
      if (onDone && isRelevant) watchCutCompletion(transferId, onDone, isRelevant);
    } catch (error) {
      toast(presentError(error), "error");
    }
  };

  const refreshSource = async (source: FsSource) => {
    preloader.current?.invalidate();
    cache.current.clear();
    services.events.filesChanged({ source, origin: instanceId });
    await Promise.all(
      visiblePaneIds
        .filter((id) => sameFilesystem(panesRef.current[id].source, source))
        .map((id) => load(id, requested.current[id].path)),
    );
  };

  const approveTargets = async (
    target: FsSource,
    directory: string,
    ops: Array<{ from: string; to: string }>,
    run: (overwrite: boolean) => void,
  ) => {
    try {
      const listing = await fs.list(target, directory);
      const conflicts = listing.entries.filter((entry) => ops.some((op) => op.to === entry.path));
      if (conflicts.length) {
        confirm({
          title: t("sftp.overwriteTitle"),
          body: t("sftp.overwriteBody", {
            names: conflicts.map((entry) => entry.name).join(", "),
            path: directory,
          }),
          confirmLabel: t("sftp.overwrite"),
          danger: true,
          onConfirm: () => run(true),
        });
      } else run(false);
    } catch (error) {
      toast(presentError(error), "error");
    }
  };

  const runBatch = async (
    _id: PaneId,
    _directory: string,
    run: (source: FsSource, from: string, to: string, overwrite?: boolean) => Promise<void>,
    source: FsSource,
    ops: Array<{ from: string; to: string }>,
    overwrite = false,
    onDone?: (path: string) => void,
    taskTitle = t("sftp.moveItems", { count: ops.length }),
  ) => {
    const execute = async (report?: (completed: number) => void) => {
      for (const [index, op] of ops.entries()) {
        await run(source, op.from, op.to, overwrite);
        onDone?.(op.from);
        report?.(index + 1);
      }
    };
    try {
      if (source.kind === "remote") {
        await runBackgroundTask({ title: taskTitle, cancellable: false }, async ({ report }) => {
          report({ progress: { completed: 0, total: ops.length, unit: "items" } });
          await execute((completed) =>
            report({ progress: { completed, total: ops.length, unit: "items" } }),
          );
        });
      } else {
        await execute();
      }
    } catch (error) {
      toast(
        presentError(error),
        "error",
        isIpcError(error) && error.details?.operation === "rename"
          ? {
              label: t("output.openFile"),
              onClick: () =>
                services.openLatestLog().catch((cause) => toast(presentError(cause), "error")),
            }
          : undefined,
      );
    } finally {
      await refreshSource(source);
    }
  };

  const transferSelected = (id: PaneId) => {
    const entries = selectedEntries(id);
    const target = panesRef.current[other(id)];
    const directory = target.state.listing?.path;
    if (entries.length === 0 || !directory) {
      return;
    }
    const source = panesRef.current[id].source;
    const action = resolveDrop(
      { source, paneId: `${instanceId}:${id}`, items: entries },
      target.source,
      directory,
      `${instanceId}:${other(id)}`,
      sameFilesystem,
    );
    if (action.kind === "noop") return;
    void approveTargets(target.source, directory, action.ops, (overwrite) => {
      if (action.kind === "copy" || action.kind === "move") {
        void runBatch(
          other(id),
          directory,
          fs.copy,
          action.source,
          action.ops,
          overwrite,
          undefined,
          t("sftp.copyItems", { count: action.ops.length }),
        );
      } else
        for (const op of action.ops)
          void startTransfer(source, op.from, target.source, op.to, false, undefined, overwrite);
    });
  };

  const clipSelection = (id: PaneId, action: "cut" | "copy") => {
    const entries = selectedEntries(id);
    if (entries.length === 0) {
      return;
    }
    setClip({
      source: panesRef.current[id].source,
      action,
      items: entries.map((entry) => ({
        path: entry.path,
        name: entry.name,
        isDir: entry.isDir,
      })),
    });
  };

  const pasteInto = (id: PaneId, directory: string) => {
    const target = panesRef.current[id].source;
    if (!clip) {
      return;
    }
    const action = planPaste(clip, target, directory, sameFilesystem);
    if (action.kind === "noop") {
      return;
    }
    const snapshot = clip;
    void approveTargets(target, directory, action.ops, (overwrite) => {
      let remaining: PasteClip | null = snapshot;
      const done =
        snapshot.action === "cut"
          ? (path: string) => {
              const current = services.getState().clip;
              if (!current || current !== remaining) return;
              const items = current.items.filter((item) => item.path !== path);
              remaining = items.length ? { ...current, items } : null;
              services.setClip(remaining);
            }
          : undefined;
      if (action.kind === "move" || action.kind === "copy") {
        void runBatch(
          id,
          directory,
          action.kind === "move" ? fs.rename : fs.copy,
          action.source,
          action.ops,
          overwrite,
          done,
          t(action.kind === "move" ? "sftp.moveItems" : "sftp.copyItems", {
            count: action.ops.length,
          }),
        );
      } else
        for (const op of action.ops)
          void startTransfer(
            action.from,
            op.from,
            action.to,
            op.to,
            action.move,
            done ? () => done(op.from) : undefined,
            overwrite,
            done ? () => remaining !== null && services.getState().clip === remaining : undefined,
          );
    });
  };

  const handleDrop = (id: PaneId, directory: string, payload: DragPayload) => {
    const model = panesRef.current[id];
    if (model.state.busy || !model.state.listing) return;
    const target = model.source;
    const action = resolveDrop(payload, target, directory, `${instanceId}:${id}`, sameFilesystem);
    if (action.kind === "noop") {
      return;
    }
    void approveTargets(target, directory, action.ops, (overwrite) => {
      if (action.kind === "move" || action.kind === "copy") {
        void runBatch(
          id,
          directory,
          action.kind === "move" ? fs.rename : fs.copy,
          action.source,
          action.ops,
          overwrite,
          undefined,
          t(action.kind === "move" ? "sftp.moveItems" : "sftp.copyItems", {
            count: action.ops.length,
          }),
        );
      } else
        for (const op of action.ops)
          void startTransfer(
            action.from,
            op.from,
            action.to,
            op.to,
            action.move,
            undefined,
            overwrite,
          );
    });
  };

  useEffect(() => {
    nativeDropRef.current = (paths, x, y) => {
      const page = pageRef.current;
      if (!page || page.getClientRects().length === 0) return;
      const element = document.elementFromPoint(x, y);
      const paneElement = element?.closest<HTMLElement>("[data-pane]");
      if (!paneElement || !page.contains(paneElement)) return;
      const id = paneElement.dataset.pane as PaneId;
      const model = panesRef.current[id];
      if (!model || model.state.busy || !model.state.listing) return;
      const columnPath = element?.closest<HTMLElement>("[data-column-path]")?.dataset.columnPath;
      const listing =
        model.state.ancestors.find((item) => item.path === columnPath) ?? model.state.listing;
      const rowPath = element?.closest<HTMLElement>("[data-path]")?.dataset.path;
      const row = listing.entries.find((entry) => entry.path === rowPath);
      const directory = row?.isDir ? row.path : listing.path;
      void Promise.all(
        paths.map(async (path) => {
          const listing = await fs.list(LOCAL_SOURCE, parentOf(path));
          const entry = listing.entries.find((item) => item.path === path);
          if (!entry) throw new Error(t("error.notFound"));
          return entry;
        }),
      )
        .then((items) => {
          const current = panesRef.current[id];
          if (
            sameSource(model.source, current.source) &&
            current.state.listing?.path === model.state.listing?.path
          )
            handleDrop(id, directory, { source: LOCAL_SOURCE, paneId: "external", items });
        })
        .catch((error: unknown) => toast(presentError(error), "error"));
    };
  });

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void services
      .onNativeDrop((paths, x, y) => nativeDropRef.current(paths, x, y))
      .then((unlisten) => {
        if (disposed) unlisten();
        else cleanup = unlisten;
      })
      .catch((error: unknown) => toast(presentError(error), "error"));
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [nativeDropRef, services]);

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

  const removeSelection = (id: PaneId) => {
    const source = panesRef.current[id].source;
    const entries = selectedEntries(id);
    if (entries.length === 0) {
      return;
    }
    const single = entries.length === 1 ? entries[0] : null;
    confirm({
      title: t("sftp.deleteTitle"),
      body: single
        ? t("sftp.deleteBody", { name: single.name })
        : t("sftp.deleteManyBody", { count: entries.length }),
      confirmLabel: t("common.delete"),
      danger: true,
      onConfirm: async () => {
        try {
          for (const entry of entries) {
            await fs.remove(source, entry.path, entry.isDir);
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
              ...(!state.busy && state.listing
                ? [
                    "parent",
                    "selectAll",
                    "paste",
                    "newFile",
                    "newFolder",
                    ...(selected.length ? ["copy", "cut", "delete"] : []),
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
