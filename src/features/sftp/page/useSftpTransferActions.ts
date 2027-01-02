import { presentError } from "@/lib/api/errors";
import type { FsSource } from "@/lib/api/types";
import { isIpcError } from "@/lib/api/types";
import {
  joinPath,
  parentOf,
  planPaste,
  resolveDrop,
  sameSource,
  separatorFor,
  type DropAction,
  type DropOp,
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

type ApprovedOp = DropOp & { overwrite: boolean };
type CutCompletion = {
  onDone: (path: string) => void;
  isRelevant: () => boolean;
};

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
  const queueTransfers = async (
    ops: ApprovedOp[],
    from: FsSource,
    to: FsSource,
    move: boolean,
    cut?: CutCompletion,
  ) => {
    const batch = { id: crypto.randomUUID(), count: ops.length };
    await Promise.all(
      ops.map(async (op) => {
        try {
          const id = await fs.transfer(from, op.from, to, op.to, move, op.overwrite, batch);
          if (cut) watchCutCompletion(id, () => cut.onDone(op.from), cut.isRelevant);
        } catch (error) {
          toast(presentError(error), "error");
        }
      }),
    );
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
    ops: DropOp[],
    run: (approved: ApprovedOp[]) => Promise<void>,
    targetValid?: () => boolean,
  ) => {
    const execute = (approved: ApprovedOp[], skipped = 0) => {
      if (targetValid && !targetValid()) {
        toast(t("error.panelUnavailable"), "error");
        return;
      }
      if (skipped) {
        toast(t("sftp.skipExistingSummary", { skipped, remaining: approved.length }), "info");
      }
      if (approved.length) void run(approved).catch((error) => toast(presentError(error), "error"));
    };
    try {
      const listing = await fs.list(target, directory);
      const separator = separatorFor(target, directory);
      // A listing can return the directory’s canonical path even when the drop targets an alias.
      const existing = new Map(
        listing.entries.map(({ name }) => [joinPath(directory, name, separator), name]),
      );
      const conflicts = new Map<string, string>();
      const remaining: ApprovedOp[] = [];
      for (const op of ops) {
        const name = existing.get(op.to);
        if (name === undefined) remaining.push({ ...op, overwrite: false });
        else conflicts.set(op.to, name);
      }
      if (!conflicts.size) {
        execute(remaining);
        return;
      }
      const skipped = ops.length - remaining.length;
      confirm({
        title: t("sftp.overwriteTitle"),
        body: t("sftp.overwriteBody", {
          names: [...conflicts.values()].join(", "),
          path: directory,
          conflicts: skipped,
          remaining: remaining.length,
        }),
        confirmLabel: t("sftp.overwrite"),
        danger: true,
        focusCancel: true,
        onConfirm: () => {
          // Each listed destination may be replaced once, even if a drop targets it twice.
          const replace = new Set(conflicts.keys());
          execute(ops.map((op) => ({ ...op, overwrite: replace.delete(op.to) })));
        },
        alternative: {
          label: t("sftp.skipExisting"),
          onSelect: () => execute(remaining, skipped),
        },
      });
    } catch (error) {
      toast(presentError(error), "error");
    }
  };

  const runBatch = async (
    run: (source: FsSource, from: string, to: string, overwrite: boolean) => Promise<void>,
    source: FsSource,
    ops: ApprovedOp[],
    taskKey: "sftp.moveItems" | "sftp.copyItems",
    onDone?: (path: string) => void,
  ) => {
    const execute = async (report?: (completed: number) => void) => {
      for (const [index, op] of ops.entries()) {
        await run(source, op.from, op.to, op.overwrite);
        onDone?.(op.from);
        report?.(index + 1);
      }
    };
    try {
      if (source.kind === "remote") {
        await runBackgroundTask(
          { title: t(taskKey, { count: ops.length }), cancellable: false },
          async ({ report }) => {
            const progress = (completed: number) =>
              report({ progress: { completed, total: ops.length, unit: "items" } });
            progress(0);
            await execute(progress);
          },
        );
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

  const executeAction = (
    action: Exclude<DropAction, { kind: "noop" }>,
    target: FsSource,
    ops: ApprovedOp[],
    cut?: CutCompletion,
  ) => {
    if (action.kind === "move") {
      return runBatch(fs.rename, action.source, ops, "sftp.moveItems", cut?.onDone);
    }
    if (action.kind === "copy") return queueTransfers(ops, action.source, target, false);
    return queueTransfers(ops, action.from, action.to, action.move, cut);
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
    void approveTargets(target.source, directory, action.ops, (ops) =>
      action.kind === "move"
        ? runBatch(fs.copy, action.source, ops, "sftp.copyItems")
        : executeAction(action, target.source, ops),
    );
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
    void approveTargets(target, directory, action.ops, (ops) => {
      if (clip.action !== "cut") return executeAction(action, target, ops);

      let remaining: PasteClip | null = clip;
      const cut: CutCompletion = {
        isRelevant: () => remaining !== null && services.getState().clip === remaining,
        onDone: (path) => {
          const current = services.getState().clip;
          if (!current || current !== remaining) return;
          const items = current.items.filter((item) => item.path !== path);
          remaining = items.length ? { ...current, items } : null;
          services.setClip(remaining);
        },
      };
      return executeAction(action, target, ops, cut);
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
    void approveTargets(
      target,
      directory,
      action.ops,
      (ops) =>
        externalTargetValid
          ? queueTransfers(ops, payload.source, target, false)
          : executeAction(action, target, ops),
      externalTargetValid,
    );
  };

  useEffect(() => {
    nativeDropRef.current = (paths, x, y) => {
      const page = pageRef.current;
      if (!page || page.getClientRects().length === 0) return;
      const element = document.elementFromPoint(x, y);
      // Only a live listing is a drop target. Never guess the current path
      // for navigation controls, column headers or a stale column/row.
      const column = element?.closest<HTMLElement>("[data-column-path]");
      const paneElement = column?.closest<HTMLElement>("[data-pane]");
      if (!column || !paneElement || !page.contains(paneElement)) return;
      const id = paneElement.dataset.pane as PaneId;
      const model = panesRef.current[id];
      if (!model || model.state.busy || !model.state.listing) return;
      const columnPath = column.dataset.columnPath;
      const listing =
        model.state.listing.path === columnPath
          ? model.state.listing
          : model.state.ancestors.find((item) => item.path === columnPath);
      if (!listing) return;
      const rowPath = element?.closest<HTMLElement>("[data-path]")?.dataset.path;
      const row = listing.entries.find((entry) => entry.path === rowPath);
      if (rowPath !== undefined && !row) return;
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
    handleDrop,
  };
}
