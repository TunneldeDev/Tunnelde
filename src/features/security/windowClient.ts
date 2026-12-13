import { invoke } from "@tauri-apps/api/core";
import type { NativePanelIdentity, PanelLease } from "@/lib/panels/native/windowProtocol";
import type { SecurityRequest } from "./api";

/** Secrets and setup replies remain in this document and direct native IPC. */
export function createSecurityWindowClient(identity: NativePanelIdentity) {
  let disposed = false;
  const check = () => {
    if (disposed) throw new Error("panel.window.disposed");
  };
  return {
    async request<T = void>(lease: PanelLease, request: SecurityRequest | { action: "lock" }) {
      check();
      const result = await invoke<T>("panel_window_security", {
        document: identity.document,
        lease,
        request,
      });
      check();
      return result;
    },
    dispose() {
      disposed = true;
    },
  };
}
