import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import type { TransferEvent } from "./types";
export interface DurableTransfer extends Omit<TransferEvent, "status"> {
  status: TransferEvent["status"] | "paused";
  updatedAt: number;
  clipboardUpload?: boolean;
  retainedCreation?: boolean;
  retainedSettlement?: "unknown" | "created" | "rejected";
  cleanupDismissed?: boolean;
  speedLimitKib?: number;
  fromSession?: string | null;
  toSession?: string | null;
  fromHostId: string | null;
  toHostId: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  fromPath?: string;
  toPath?: string;
  backupRecovery?: { backup: string; destination: string } | null;
  artifactRecovery?: string | null;
  skippedLinks?: string[];
}
export const transferApi = {
  list: () => invoke<DurableTransfer[]>("durable_transfer_list"),
  pause: (id: string) => invoke<void>("durable_transfer_pause", { id }),
  resume: (id: string) => invoke<void>("durable_transfer_resume", { id }),
  clear: (id: string) => invoke<DurableTransfer | null>("durable_transfer_clear", { id }),
  removeTask: (id: string, permanent: boolean) =>
    invoke<void>("durable_transfer_remove_task", { id, permanent }),
  setCleanupDismissed: (id: string, dismissed: boolean) =>
    invoke<void>("durable_transfer_set_cleanup_dismissed", { id, dismissed }),
  setSpeedLimit: (id: string, kib: number) => invoke<void>("transfer_set_speed_limit", { id, kib }),
};

export type TransferLinkAction = "preserve" | "follow" | "skip";
export interface TransferBatch {
  id: string;
  count: number;
}
export interface TransferLinkQuestion {
  id: string;
  taskId: string;
  batchId: string;
  path: string;
  target: string;
  resolved: string | null;
  error: string | null;
  unavailable: TransferLinkAction[];
}
export const transferLinksApi = {
  questions: () => invoke<TransferLinkQuestion[]>("transfer_link_questions"),
  decide: (taskId: string, questionId: string, action: TransferLinkAction, applyAll: boolean) =>
    invoke<void>("transfer_link_decide", { taskId, questionId, action, applyAll }),
};
