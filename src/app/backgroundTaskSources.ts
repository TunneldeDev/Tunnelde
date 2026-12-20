import { registerBackgroundTaskSource, type BackgroundTask } from "@/lib/tasks/background";
import { registerTaskPresentation } from "@/features/tasks/presentation";
import { TransferBackgroundTask } from "@/features/sftp/transfers/TransferBackgroundTask";
import { useTransfers } from "@/store/files/transfers";
import { useMarketplace } from "@/store/plugins/marketplace";
import { usePlugins } from "@/store/plugins";
import i18n from "@/i18n/i18n";
import { useEditorCleanup } from "@/store/editors/editorCleanup";
import { presentError } from "@/lib/api/errors";
import { api } from "@/lib/api/ipc";

const PHASE_KEYS = {
  connecting: "market.phase.connecting",
  downloading: "market.phase.downloading",
  downloaded: "market.phase.downloaded",
  verifying: "market.phase.verifying",
  installing: "market.phase.installing",
  done: "market.phase.done",
} as const;

/** Feature adapters provide snapshots; the shared panel never imports their stores. */
export function registerBackgroundTaskSources(): () => void {
  const stopView = registerTaskPresentation("transfers", TransferBackgroundTask);
  const cleanups = [stopView];
  try {
    cleanups.push(
      registerBackgroundTaskSource({
        id: "editor-cleanup",
        subscribe: (listener) => {
          const stop = useEditorCleanup.subscribe(listener);
          i18n.on("languageChanged", listener);
          return () => {
            stop();
            i18n.off("languageChanged", listener);
          };
        },
        snapshot: () =>
          useEditorCleanup.getState().items.map((item) => ({
            id: item.id,
            title: i18n.t(
              item.running
                ? "editor.operationInProgress"
                : item.source === "native" || item.source === "diagnostic"
                  ? "editor.nativeRecoveryTitle"
                  : "editor.cleanupTitle",
            ),
            status: item.running ? "running" : "attention",
            execution: "native",
            updatedAt: item.updatedAt,
            message:
              item.source === "native" || item.source === "diagnostic"
                ? [item.address, item.path].filter(Boolean).join(" · ")
                : `${item.source === "local" ? i18n.t("sftp.local") : item.address} · ${item.directory}`,
            error:
              !item.running && item.error
                ? presentError({ code: "editorCleanup", message: item.error })
                : undefined,
            actions: [
              ...(item.action === "cancel"
                ? [
                    {
                      id: "cancel",
                      label: i18n.t("editor.cancelSave"),
                      run: () => useEditorCleanup.getState().cancelSave(item.id),
                    },
                  ]
                : item.action === "inspect"
                  ? []
                  : [
                      {
                        id: "retry",
                        disabled: item.running,
                        label: i18n.t(
                          item.action === "reload"
                            ? "editor.reloadRecoveryRecords"
                            : item.source !== "native"
                              ? "editor.retryCleanup"
                              : item.action === "discard"
                                ? "editor.nativeDiscardUnsent"
                                : item.action === "finish"
                                  ? "editor.nativeFinishRecovery"
                                  : item.action === "release"
                                    ? "editor.nativeReleaseBackup"
                                    : "editor.nativeQueryOriginal",
                        ),
                        run: () => useEditorCleanup.getState().retry(item.id),
                      },
                    ]),
              ...(item.source === "native" || item.source === "diagnostic"
                ? [
                    {
                      id: "logs",
                      label: i18n.t("editor.nativeOpenLog"),
                      run: () => api.openLatestLog(),
                    },
                  ]
                : []),
            ],
          })),
      }),
    );
    cleanups.push(
      registerBackgroundTaskSource({
        id: "transfers",
        subscribe: (listener) => useTransfers.subscribe(listener),
        snapshot: () =>
          useTransfers.getState().items.map(
            (item) =>
              ({
                id: item.id,
                title: item.retainedCreation
                  ? i18n.t("sftp.retainedCreationTask", { name: item.name })
                  : item.name,
                status: ["failed", "cleanupPending"].includes(item.status)
                  ? "attention"
                  : item.status,
                dismissed: item.status === "cleanupPending" && item.cleanupDismissed,
                updatedAt: item.updatedAt,
                execution: "native",
                progress: item.retainedCreation
                  ? undefined
                  : { completed: item.transferred, total: item.total, unit: "bytes" },
                actions: [
                  ...(["done", "cancelled", "failed"].includes(item.status)
                    ? [
                        {
                          id: "clear",
                          label: "",
                          disabled: item.clearing,
                          run: () => useTransfers.getState().clear(item.id),
                        },
                      ]
                    : []),
                  {
                    id: "forceRemove",
                    label: "",
                    disabled: item.clearing || item.changingVisibility,
                    run: () => useTransfers.getState().removeTask(item.id, false),
                  },
                  {
                    id: "delete",
                    label: "",
                    disabled: !item.cleanupDismissed || item.clearing || item.changingVisibility,
                    run: () => useTransfers.getState().removeTask(item.id, true),
                  },
                ],
              }) as BackgroundTask,
          ),
      }),
    );
    cleanups.push(
      registerBackgroundTaskSource({
        id: "marketplace",
        subscribe: (listener) => {
          const stop = useMarketplace.subscribe(listener);
          i18n.on("languageChanged", listener);
          return () => {
            stop();
            i18n.off("languageChanged", listener);
          };
        },
        snapshot: () =>
          Object.entries(useMarketplace.getState().tasks).map(([id, task]) => {
            const name =
              Object.values(useMarketplace.getState().catalogues)
                .flatMap((catalogue) => catalogue.entries)
                .find((entry) => entry.id === id)?.name ??
              usePlugins.getState().items.find((plugin) => plugin.id === id)?.name ??
              id;
            return {
              id: task.taskId,
              title: i18n.t("tasks.installPlugin", { name }),
              status:
                task.phase === "failed"
                  ? "attention"
                  : task.phase === "done"
                    ? "done"
                    : task.phase === "cancelled"
                      ? "cancelled"
                      : "running",
              execution: "webview",
              updatedAt: 0,
              progress: { completed: task.received, total: task.total, unit: "bytes" },
              message: i18n.t(
                PHASE_KEYS[task.phase as keyof typeof PHASE_KEYS] ?? "market.phase.connecting",
              ),
              actions: ["done", "failed", "cancelled"].includes(task.phase)
                ? []
                : [
                    {
                      id: "cancel",
                      label: "",
                      disabled: useMarketplace.getState().cancelling.includes(id),
                      run: () => useMarketplace.getState().cancel(id),
                    },
                  ],
            };
          }),
      }),
    );
  } catch (error) {
    for (const dispose of cleanups.reverse()) dispose();
    throw error;
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const dispose of cleanups.reverse()) dispose();
  };
}
