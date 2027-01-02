import { create } from "zustand";

import type { Group, Host } from "@/lib/api/types";

interface ConfirmAction {
  label: string;
  onSelect: () => void | Promise<void>;
}

export interface ConfirmOptions {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  preformatted?: boolean;
  focusCancel?: boolean;
  alternative?: ConfirmAction;
  onConfirm: () => void | Promise<void>;
}

export type DialogState =
  | { kind: "none" }
  | { kind: "connectionMethods" }
  | {
      kind: "group";
      group: Group | null;
      scope?: "forwarding";
      parentId?: string;
      onCreated?: () => void;
    }
  | {
      kind: "connect";
      host: Host;
      after: "terminal" | "sftp" | "monitor" | "processes" | "background";
      intent: "connect" | "installKey";
      error?: string;
      onClosed?: () => void;
    }
  | ({ kind: "confirm" } & ConfirmOptions);

interface DialogStore {
  dialog: DialogState;
  openConnectionMethods: () => void;
  openGroup: (group?: Group | null) => void;
  openForwardingGroup: (group?: Group | null, parentId?: string, onCreated?: () => void) => void;
  openConnect: (
    host: Host,
    after?: "terminal" | "sftp" | "monitor" | "processes" | "background",
    intent?: "connect" | "installKey",
    error?: string,
    onClosed?: () => void,
  ) => void;
  confirm: (options: ConfirmOptions) => void;
  close: () => void;
}

export const useDialogs = create<DialogStore>((set, get) => {
  const replace = (dialog: DialogState) => {
    const previous = get().dialog;
    set({ dialog });
    if (previous.kind === "connect") previous.onClosed?.();
  };
  return {
    dialog: { kind: "none" },
    openConnectionMethods: () => replace({ kind: "connectionMethods" }),
    openGroup: (group = null) => replace({ kind: "group", group }),
    openForwardingGroup: (group = null, parentId, onCreated) =>
      replace({ kind: "group", group, scope: "forwarding", parentId, onCreated }),
    openConnect: (host, after = "terminal", intent = "connect", error, onClosed) =>
      replace({ kind: "connect", host, after, intent, error, ...(onClosed ? { onClosed } : {}) }),
    confirm: (options) => replace({ kind: "confirm", ...options }),
    close: () => replace({ kind: "none" }),
  };
});
