import { transferApi } from "@/lib/api/transfers";
import { isTauri } from "@/lib/api/ipc";
import { create } from "zustand";

import { api } from "@/lib/api/ipc";
import { presentError } from "@/lib/api/errors";
import { toast } from "@/store/ui/toasts";
import type { TransferEvent } from "@/lib/api/types";
import { sampleTransfer, type TransferRate } from "@/lib/files/transferProgress";
import { transferNeedsReview, transferRequiresLiveSource } from "@/lib/files/transferRecovery";

export interface TransferItem extends Omit<TransferEvent, "status"> {
  status: TransferEvent["status"] | "paused";
  durable?: boolean;
  clipboardUpload?: boolean;
  retainedCreation?: boolean;
  retainedSettlement?: "unknown" | "created" | "rejected";
  cleanupDismissed?: boolean;
  changingVisibility?: boolean;
  updatedAt: number;
  cancelling?: boolean;
  pausing?: boolean;
  clearing?: boolean;
  rate?: TransferRate;
  speedLimitKib?: number;
  fromSession?: string | null;
  toSession?: string | null;
  fromHostId?: string | null;
  toHostId?: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  fromPath?: string;
  toPath?: string;
  backupRecovery?: { backup: string; destination: string } | null;
  artifactRecovery?: string | null;
  skippedLinks?: string[];
}

export interface TransferOperationOptions {
  onError?: (error: unknown) => void;
}
function reportTransferError(error: unknown, options?: TransferOperationOptions) {
  if (options?.onError) options.onError(error);
  else toast(presentError(error), "error");
}

interface TransfersStore {
  items: TransferItem[];
  apply: (event: TransferEvent) => void;
  cancel: (id: string, options?: TransferOperationOptions) => Promise<void>;
  hydrate: () => Promise<void>;
  pause: (id: string, options?: TransferOperationOptions) => Promise<void>;
  resume: (id: string, options?: TransferOperationOptions) => Promise<void>;
  clear: (id: string, options?: TransferOperationOptions) => Promise<void>;
  removeTask: (id: string, permanent: boolean) => Promise<void>;
  setCleanupDismissed: (id: string, dismissed: boolean) => Promise<void>;
  setSpeedLimit: (id: string, kib: number, options?: TransferOperationOptions) => Promise<boolean>;
}

const KEEP_FINISHED = 6;
// Prevent progress already in transit from resurrecting a permanently deleted row.
const deletedTasks = new Set<string>();
let snapshotRequest = 0;

export const useTransfers = create<TransfersStore>((set, get) => ({
  items: [],
  setSpeedLimit: async (id, kib, options) => {
    const item = get().items.find((x) => x.id === id);
    if (!item || item.status !== "running" || item.cancelling || item.pausing || item.clearing)
      return false;
    try {
      await transferApi.setSpeedLimit(id, kib);
      set((state) => ({
        items: state.items.map((x) => (x.id === id ? { ...x, speedLimitKib: kib } : x)),
      }));
      return true;
    } catch (error) {
      reportTransferError(error, options);
      return false;
    }
  },
  hydrate: async () => {
    if (!isTauri()) return;
    const request = ++snapshotRequest;
    const initial = new Map(get().items.map((item) => [item.id, item]));
    try {
      const rows = await transferApi.list();
      if (request !== snapshotRequest) return;
      const current = new Map(get().items.map((item) => [item.id, item]));
      const journalIds = new Set(rows.map((row) => row.id));
      // Cleanup can complete after the snapshot was taken but before delivery.
      const liveRows = rows.filter(
        (row) => !deletedTasks.has(row.id) && (!initial.has(row.id) || current.has(row.id)),
      );
      set((state) => ({
        items: [
          ...state.items.filter(
            (x) => !journalIds.has(x.id) && (!x.durable || initial.get(x.id) !== x),
          ),
          ...liveRows.map((row) => {
            const previous = current.get(row.id);
            const start = initial.get(row.id);
            const newer =
              previous &&
              (previous.updatedAt > row.updatedAt ||
                (previous.updatedAt === row.updatedAt &&
                  previous.status !== "running" &&
                  row.status === "running"));
            const item = newer ? previous : row;
            return {
              ...item,
              durable: true,
              pluginId: row.pluginId,
              clipboardUpload: row.clipboardUpload,
              fromSession: item.fromSession ?? row.fromSession,
              toSession: item.toSession ?? row.toSession,
              fromHostId: item.fromHostId ?? row.fromHostId,
              toHostId: item.toHostId ?? row.toHostId,
              fromAddress: item.fromAddress ?? row.fromAddress,
              toAddress: item.toAddress ?? row.toAddress,
              fromPath: item.fromPath ?? row.fromPath,
              toPath: item.toPath ?? row.toPath,
              // A newer progress event has no recovery metadata; the journal
              // remains the source for the last known backup location.
              skippedLinks: row.skippedLinks,
              backupRecovery: item.backupRecovery ?? row.backupRecovery,
              artifactRecovery: item.artifactRecovery ?? row.artifactRecovery,
              clearing: previous?.clearing,
              changingVisibility: previous?.changingVisibility,
              cleanupDismissed:
                previous?.cleanupDismissed !== start?.cleanupDismissed
                  ? previous?.cleanupDismissed
                  : row.cleanupDismissed,
              speedLimitKib:
                previous?.speedLimitKib !== start?.speedLimitKib
                  ? previous?.speedLimitKib
                  : (row.speedLimitKib ?? previous?.speedLimitKib),
              cancelling: item.status === "running" ? previous?.cancelling : undefined,
              pausing: item.status === "running" ? previous?.pausing : undefined,
              rate:
                item.status === "running"
                  ? (previous?.rate ?? sampleTransfer(undefined, item.transferred, Date.now()))
                  : previous?.rate,
            };
          }),
        ],
      }));
    } catch (error) {
      if (request !== snapshotRequest) return;
      toast(presentError(error), "error");
    }
  },
  pause: async (id, options) => {
    const item = get().items.find((x) => x.id === id);
    if (
      !item ||
      transferRequiresLiveSource(item) ||
      item.status !== "running" ||
      item.pausing ||
      item.cancelling ||
      item.clearing
    )
      return;
    set((state) => ({
      items: state.items.map((x) => (x.id === id ? { ...x, pausing: true } : x)),
    }));
    await transferApi.pause(id).catch((error) => {
      set((state) => ({
        items: state.items.map((x) => (x.id === id ? { ...x, pausing: false } : x)),
      }));
      reportTransferError(error, options);
    });
  },
  resume: async (id, options) => {
    const previous = get().items.find((x) => x.id === id);
    if (
      !previous ||
      transferRequiresLiveSource(previous) ||
      previous.status === "running" ||
      previous.status === "cancelled" ||
      previous.status === "cleanupPending" ||
      previous.clearing ||
      transferNeedsReview(previous.error) ||
      previous.status === "done"
    )
      return;
    set((state) => ({
      items: state.items.map((x) =>
        x.id === id
          ? {
              ...x,
              status: "running",
              cancelling: false,
              pausing: false,
              error: null,
              rate: sampleTransfer(
                x.rate ? { ...x.rate, samples: [] } : undefined,
                x.transferred,
                Date.now(),
              ),
            }
          : x,
      ),
    }));
    await transferApi.resume(id).catch((error) => {
      set((state) => ({
        items: state.items.map((x) => (x.id === id && x.status === "running" ? previous : x)),
      }));
      reportTransferError(error, options);
    });
  },
  setCleanupDismissed: async (id, dismissed) => {
    const item = get().items.find((entry) => entry.id === id);
    if (
      item?.status !== "cleanupPending" ||
      item.clearing ||
      item.changingVisibility ||
      item.cancelling ||
      item.pausing ||
      Boolean(item.cleanupDismissed) === dismissed
    )
      throw new Error("plugin.backgroundTasks.actionUnavailable");
    set((state) => ({
      items: state.items.map((entry) =>
        entry.id === id ? { ...entry, changingVisibility: true } : entry,
      ),
    }));
    let saved = false;
    try {
      await transferApi.setCleanupDismissed(id, dismissed);
      saved = true;
    } finally {
      set((state) => ({
        items: state.items.map((entry) => {
          if (entry.id !== id || !entry.changingVisibility) return entry;
          if (!saved || entry.status !== "cleanupPending")
            return { ...entry, changingVisibility: false };
          return {
            ...entry,
            durable: true,
            cleanupDismissed: dismissed,
            changingVisibility: false,
          };
        }),
      }));
    }
  },
  clear: async (id, options) => {
    const item = get().items.find((x) => x.id === id);
    if (!item || item.status === "running" || item.clearing || item.changingVisibility) return;
    if (!item.durable && item.status !== "cleanupPending") {
      set((state) => ({ items: state.items.filter((x) => x.id !== id) }));
      return;
    }
    set((state) => ({
      items: state.items.map((x) => (x.id === id ? { ...x, clearing: true } : x)),
    }));
    await transferApi
      .clear(id)
      .then((pending) =>
        set((state) => ({
          items: pending
            ? state.items.map((x) =>
                x.id === id
                  ? { ...x, ...pending, durable: true, clearing: false, rate: undefined }
                  : x,
              )
            : state.items.filter((x) => x.id !== id),
        })),
      )
      .catch((error) => {
        set((state) => ({
          items: state.items.map((x) => (x.id === id ? { ...x, clearing: false } : x)),
        }));
        reportTransferError(error, options);
      });
  },
  removeTask: async (id, permanent) => {
    const item = get().items.find((entry) => entry.id === id);
    if (!item || item.clearing || item.changingVisibility || (permanent && !item.cleanupDismissed))
      throw new Error("plugin.backgroundTasks.actionUnavailable");
    set((state) => ({
      items: state.items.map((entry) =>
        entry.id === id ? { ...entry, changingVisibility: true } : entry,
      ),
    }));
    try {
      if (item.durable || item.status === "running" || item.status === "cleanupPending")
        await transferApi.removeTask(id, permanent);
      if (permanent) deletedTasks.add(id);
      set((state) => ({
        items: state.items.flatMap((entry) =>
          entry.id !== id
            ? [entry]
            : permanent
              ? []
              : [
                  {
                    ...entry,
                    status: "cleanupPending" as const,
                    cleanupDismissed: true,
                    changingVisibility: false,
                  },
                ],
        ),
      }));
    } catch (error) {
      set((state) => ({
        items: state.items.map((entry) =>
          entry.id === id ? { ...entry, changingVisibility: false } : entry,
        ),
      }));
      throw error;
    }
  },

  apply: (event) => {
    if (deletedTasks.has(event.id)) return;
    const next: TransferItem = { ...event, updatedAt: Date.now() };
    set((state) => {
      const previous = state.items.find((item) => item.id === event.id);
      if (previous && previous.status !== "running" && event.status === "running") return state;
      // Pending disposal cannot resume. Only the journal can retire it or
      // override its visibility after late delivery of an old worker event.
      if (previous?.status === "cleanupPending" && event.status !== "cleanupPending") return state;
      next.durable = previous?.durable;
      next.clipboardUpload = previous?.clipboardUpload;
      next.retainedCreation = previous?.retainedCreation;
      next.retainedSettlement = previous?.retainedSettlement;
      next.pluginId = event.pluginId ?? previous?.pluginId;
      next.clearing = previous?.clearing;
      next.cleanupDismissed = previous?.cleanupDismissed;
      next.changingVisibility = previous?.changingVisibility;
      next.skippedLinks = previous?.skippedLinks;
      next.speedLimitKib = previous?.speedLimitKib;
      next.fromSession = previous?.fromSession;
      next.toSession = previous?.toSession;
      next.fromHostId = previous?.fromHostId;
      next.toHostId = previous?.toHostId;
      next.fromAddress = previous?.fromAddress;
      next.toAddress = previous?.toAddress;
      next.fromPath = previous?.fromPath;
      next.toPath = previous?.toPath;
      next.backupRecovery = previous?.backupRecovery;
      next.artifactRecovery = previous?.artifactRecovery;
      next.total = Math.max(event.total, previous?.total ?? 0);
      next.rate = previous?.rate;
      if (event.status === "running") {
        next.cancelling = previous?.cancelling;
        next.pausing = previous?.pausing;
        // Resumed jobs emit an initial zero before verifying existing target bytes.
        next.transferred = Math.max(event.transferred, previous?.transferred ?? 0);
        next.rate = sampleTransfer(previous?.rate, next.transferred, next.updatedAt);
      }
      // Progress must not reorder rows while a user is clicking their controls.
      const merged = previous
        ? state.items.map((item) => (item.id === event.id ? next : item))
        : [...state.items, next];
      const finished = merged.filter((item) => !item.durable && item.status !== "running");
      const running = merged.filter((item) => item.durable || item.status === "running");
      const trimmed = [...running, ...finished.slice(-KEEP_FINISHED)];
      return { items: trimmed };
    });
  },

  cancel: async (id, options) => {
    const item = get().items.find((entry) => entry.id === id);
    if (item && item.status === "running" && !item.cancelling && !item.pausing && !item.clearing) {
      set((state) => ({
        items: state.items.map((entry) =>
          entry.id === id ? { ...entry, cancelling: true } : entry,
        ),
      }));
      await api.transferCancel(id).catch((error: unknown) => {
        set((state) => ({
          items: state.items.map((entry) =>
            entry.id === id ? { ...entry, cancelling: false } : entry,
          ),
        }));
        reportTransferError(error, options);
      });
    }
  },
}));
