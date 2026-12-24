import { invoke } from "@tauri-apps/api/core";

export type BackupScope = "settings" | "hosts";
export interface BackupRequest {
  scope: BackupScope;
  url: string;
  credentials:
    | { provider: "webdav"; username: string; password: string }
    | { provider: "s3"; region: string; access: string; secret: string };
  passphrase: string;
  action: { kind: "review" } | { kind: "create" | "replace" | "restore"; token: string };
}

export interface BackupReview {
  kind: "review";
  token: string;
  backupAt: string | null;
  changed: string[];
  canReplace: boolean;
  localHosts: number | null;
  remoteHosts: number | null;
}

export type BackupReply =
  BackupReview | { kind: "uploaded" | "restored" } | { kind: "hostPreview"; token: string };

// Like security proofs, credentials bypass diagnostic wrappers and action queues.
export const requestBackup = (request: BackupRequest) =>
  invoke<BackupReply>("settings_backup", { request });
