import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import type { NativePanelIdentity, PanelLease } from "@/lib/panels/native/windowProtocol";
import type {
  RdpConnectionTarget,
  RdpCredentials,
  RdpInputRequest,
  RdpSessionSnapshot,
} from "@/lib/api/rdp";
import type {
  DesktopHostProfile,
  DesktopHostRequest,
  DesktopHostTarget,
} from "@/lib/api/desktopHosts";

export type RdpViewTarget = { kind: "owned"; lease: PanelLease } | { kind: "staged"; id: string };

export function createRdpWindowClient(identity: NativePanelIdentity) {
  let disposed = false;
  const request = async <T>(request: Record<string, unknown>): Promise<T> => {
    if (disposed) throw new Error("panel.window.disposed");
    const result = await invoke<T>("panel_window_rdp", { document: identity.document, request });
    if (disposed) throw new Error("panel.window.disposed");
    return result;
  };
  return {
    close: (sessionId: string) => request<void>({ action: "close", sessionId }),
    bind: (sessionId: string, savedTarget?: DesktopHostTarget) =>
      request<PanelLease>({ action: "bind", sessionId, ...(savedTarget ? { savedTarget } : {}) }),
    session: (target: RdpViewTarget) =>
      request<RdpSessionSnapshot | null>({ action: "session", target }),
    readPassword: (target: RdpViewTarget) => request<string>({ action: "readPassword", target }),
    writePassword: (lease: PanelLease, value: string) =>
      request<void>({ action: "writePassword", lease, value }),
    connect: (lease: PanelLease, credentials: RdpCredentials) =>
      request<RdpSessionSnapshot>({ action: "connect", lease, request: credentials }),
    probe: (lease: PanelLease, target: RdpConnectionTarget) =>
      request<RdpSessionSnapshot>({ action: "probe", lease, target }),
    profile: (lease: PanelLease, profile: DesktopHostRequest) =>
      request<DesktopHostProfile>({ action: "profile", lease, request: profile }),
    disconnect: (lease: PanelLease) => request<RdpSessionSnapshot>({ action: "disconnect", lease }),
    trustCertificate: (lease: PanelLease, generation: number, fingerprint: string) =>
      request<RdpSessionSnapshot>({ action: "trustCertificate", lease, generation, fingerprint }),
    input: (lease: PanelLease, generation: number, input: RdpInputRequest) =>
      request<void>({ action: "input", lease, generation, request: input }),
    frame: async (lease: PanelLease, generation: number, after: number) => {
      if (disposed) throw new Error("panel.window.disposed");
      return new Uint8Array(
        await invoke<ArrayBuffer>("panel_window_rdp_frame", {
          document: identity.document,
          lease,
          generation,
          after,
        }),
      );
    },
    dispose() {
      disposed = true;
    },
  };
}
