import type { TransferBatch } from "@/lib/api/transfers";
import { presentError } from "@/lib/api/errors";
import type { FsSource } from "@/lib/api/types";
import { isIpcError } from "@/lib/api/types";
import {
  parentOf,
  planPaste,
  resolveDrop,
  sameSource,
  type DragPayload,
  type PasteClip,
} from "@/lib/files/dnd";
import { runBackgroundTask } from "@/lib/tasks/background";
import { toast } from "@/store/ui/toasts";
import { useEffect } from "react";

import { LOCAL_SOURCE } from "@/lib/files/fs";
import { other, type PaneId } from "./model";
import type { useSftpPageModel } from "./useSftpPageModel";
import type { useSftpPageSelection } from "./useSftpPageSelection";
export function useSftpTransferActions({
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
}: {
  fs: ReturnType<typeof useSftpPageModel>["fs"];
  watchCutCompletion: ReturnType<typeof useSftpPageModel>["watchCutCompletion"];
  invalidate: ReturnType<typeof useSftpPageModel>["invalidate"];
  services: ReturnType<typeof useSftpPageModel>["services"];
  instanceId: ReturnType<typeof useSftpPageModel>["instanceId"];
  visiblePaneIds: ReturnType<typeof useSftpPageModel>["visiblePaneIds"];
  sameFilesystem: ReturnType<typeof useSftpPageModel>["sameFilesystem"];
  panesRef: ReturnType<typeof useSftpPageModel>["panesRef"];
  load: ReturnType<typeof useSftpPageModel>["load"];
  requested: ReturnType<typeof useSftpPageModel>["requested"];
  confirm: ReturnType<typeof useSftpPageModel>["confirm"];
  t: ReturnType<typeof useSftpPageModel>["t"];
  selectedEntries: ReturnType<typeof useSftpPageSelection>["selectedEntries"];
  setClip: ReturnType<typeof useSftpPageModel>["setClip"];
  clip: ReturnType<typeof useSftpPageModel>["clip"];
  nativeDropRef: ReturnType<typeof useSftpPageModel>["nativeDropRef"];
  pageRef: ReturnType<typeof useSftpPageModel>["pageRef"];
}) {
  const startTransfer = async (
    from: FsSource,
    fromPath: string,
    to: FsSource,
    toPath: string,
    move: boolean,
    onDone?: () => void,
    overwrite = false,
    isRelevant?: () => boolean,
    batch?: TransferBatch,
  ) => {
    try {
      const transferId = await fs.transfer(from, fromPath, to, toPath, move, overwrite, batch);
      if (onDone && isRelevant) watchCutCompletion(transferId, onDone, isRelevant);
    } catch (error) {
      toast(presentError(error), "error");
    }
  };

  const refreshSource = async (source: FsSource) => {
    invalidate();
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
      const batch = { id: crypto.randomUUID(), count: action.ops.length };
      if (action.kind === "move") {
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
          void startTransfer(
            source,
            op.from,
            target.source,
            op.to,
            false,
            undefined,
            overwrite,
            undefined,
            batch,
          );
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
      const batch = { id: crypto.randomUUID(), count: action.ops.length };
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
      if (action.kind === "move") {
        void runBatch(
          id,
          directory,
          fs.rename,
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
            action.kind === "copy" ? action.source : action.from,
            op.from,
            action.kind === "copy" ? target : action.to,
            op.to,
            action.kind === "copy" ? false : action.move,
            done ? () => done(op.from) : undefined,
            overwrite,
            done ? () => remaining !== null && services.getState().clip === remaining : undefined,
            batch,
          );
    });
  };

  const handleDrop = (
    id: PaneId,
    directory: string,
    payload: DragPayload,
    externalTargetValid?: () => boolean,
  ) => {
    const model = panesRef.current[id];
    if (model.state.busy || !model.state.listing) return;
    const target = model.source;
    const action = resolveDrop(payload, target, directory, `${instanceId}:${id}`, sameFilesystem);
    if (action.kind === "noop") {
      return;
    }
    void approveTargets(target, directory, action.ops, (overwrite) => {
      const batch = { id: crypto.randomUUID(), count: action.ops.length };
      if (externalTargetValid) {
        if (!externalTargetValid()) {
          toast(t("error.panelUnavailable"), "error");
          return;
        }
        for (const op of action.ops)
          void startTransfer(
            payload.source,
            op.from,
            target,
            op.to,
            false,
            undefined,
            overwrite,
            undefined,
            batch,
          );
      } else if (action.kind === "move") {
        void runBatch(
          id,
          directory,
          fs.rename,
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
            action.kind === "copy" ? action.source : action.from,
            op.from,
            action.kind === "copy" ? target : action.to,
            op.to,
            action.kind === "copy" ? false : action.move,
            undefined,
            overwrite,
            undefined,
            batch,
          );
    });
  };

  useEffect(() => {
    nativeDropRef.current = (paths, x, y) => {
      const page = pageRef.current;
      if (!page || page.getClientRects().length === 0) return;
      const element = document.elementFromPoint(x, y);
      // The tree is navigation only. A drop there must not target the current list.
      if (element?.closest(".sftp-tree")) return;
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
      const targetValid = () => {
        const current = panesRef.current[id];
        return (
          page.isConnected &&
          page.getClientRects().length > 0 &&
          !current.state.busy &&
          sameSource(model.source, current.source) &&
          current.state.listing?.path === model.state.listing?.path
        );
      };
      void Promise.all(
        paths.map(async (path) => {
          const listing = await fs.list(LOCAL_SOURCE, parentOf(path));
          const entry = listing.entries.find((item) => item.path === path);
          if (!entry) throw new Error(t("error.notFound"));
          return entry;
        }),
      )
        .then((items) => {
          if (!targetValid()) {
            toast(t("error.panelUnavailable"), "error");
            return;
          }
          handleDrop(id, directory, { source: LOCAL_SOURCE, items }, targetValid);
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
  return {
    refreshSource,
    clipSelection,
    pasteInto,
    transferSelected,
    approveTargets,
    handleDrop,
    runBatch,
    startTransfer,
  };
}
