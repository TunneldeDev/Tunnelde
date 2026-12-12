import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";

export type CredentialMode = "original" | "unified";
export type UnlockPolicy = "password" | "either" | "both";
export interface SecurityPolicy {
  unlock: UnlockPolicy;
  idleSeconds: number | null;
  lockOnScreen: boolean;
  lockOnSleep: boolean;
  digits: number;
  period: number;
  backupCount: number;
}
export interface SecurityStatus {
  mode: CredentialMode;
  enabled: boolean;
  locked: boolean;
  generation: number;
  policy: SecurityPolicy;
  totpEnabled: boolean;
  backupRemaining: number;
  systemAvailable: boolean;
  migrationPending: number;
  migrationCompleted: number;
  migrationTarget: CredentialMode | null;
  retryAfter: number;
  retiredDevicePending: boolean;
}
export interface Proof {
  password: string;
  code: string;
  system: boolean;
  recovery: string;
}
export const emptyProof = (): Proof => ({ password: "", code: "", system: false, recovery: "" });
export interface SecuritySetup {
  id: string;
  recoveryKey: string | null;
  backupCodes: string[];
  secret: string | null;
  uri: string | null;
  qrSvg: string | null;
}
export type SecurityRequest =
  | { action: "unlock" | "disable" | "disableTotp"; proof: Proof }
  | { action: "protect"; proof: Proof; password: string; policy: SecurityPolicy }
  | { action: "policy"; proof: Proof; policy: SecurityPolicy }
  | { action: "totp"; proof: Proof; digits: number; period: number; count: number }
  | { action: "backups"; proof: Proof; count: number }
  | { action: "confirm"; id: string; code: string }
  | { action: "preview" | "migrate"; target: CredentialMode }
  | {
      action: "cancel" | "migrationStep" | "cancelMigration" | "protectKeys" | "retryDeviceCleanup";
    };

// Security requests deliberately bypass diagnostic argument capture. Passwords,
// recovery material and setup replies live only in the current document.
export const securityApi = {
  status: () => invoke<SecurityStatus>("security_status"),
  request: <T = void>(request: SecurityRequest) => invoke<T>("security_command", { request }),
  lock: () => invoke<void>("security_lock"),
  activity: () => invoke<void>("security_activity"),
  openSettings: () => invoke<void>("security_open_settings"),
};
export const useSecurity = create<{ status: SecurityStatus | null; refresh(): Promise<void> }>(
  (set) => ({
    status: null,
    async refresh() {
      const status = await securityApi.status();
      set((state) => {
        // An older status response must not overwrite a newer lock generation.
        if (state.status && status.generation < state.status.generation) return state;
        return { status };
      });
    },
  }),
);
