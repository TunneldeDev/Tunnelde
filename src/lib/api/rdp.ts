import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import { desktopHostProfile } from "./desktopHosts";
import type { RdpCursorMode } from "./desktopHosts";

export type RdpStatus =
  "probing" | "connecting" | "reconnecting" | "connected" | "disconnected" | "error";

export interface RdpSessionSnapshot {
  sessionId: string;
  generation: number;
  inputEpoch: number;
  reconnectAttempt?: number;
  stalledResize?: { id: number; width: number; height: number };
  revision: number;

  status: RdpStatus;
  error:
    | "rdp.connectionFailed"
    | "rdp.frameUnavailable"
    | "rdp.certificateRequired"
    | "rdp.reconnectionFailed"
    | "rdp.reconnectCertificateRequired"
    | null;
  certificate: RdpCertificateChallenge | null;
  target?: RdpConnectionTarget | null;
}

export interface RdpCertificateChallenge {
  host: string;
  port: number;
  fingerprint: string;
  previousFingerprint: string | null;
}

export interface RdpConnectionTarget {
  host: string;
  port: number;
  username?: string;
  hostId?: string;
}

export interface RdpCredentials extends RdpConnectionTarget, RdpConnectionOptionsPayload {
  username: string;
  sessionId: string;
  width: number;
  height: number;
  password: string;
  domain?: string;
}

export interface RdpConnectionOptionsPayload {
  colorDepth: 16 | 32;
  redirectPrinters: boolean;
  clipboardSync: boolean;
  connectionSpeed: "modem" | "broadband" | "lan";
  bitmapCache: boolean;
  desktopComposition: boolean;
  customWidth: number;
  customHeight: number;
  applicationShortcuts: boolean;
  cursorMode: RdpCursorMode;
}

export type RdpInputRequest =
  | { kind: "secureAttention" }
  | { kind: "text"; text: string }
  | { kind: "resize"; width: number; height: number }
  | { kind: "retryResize"; id: number }
  | { kind: "pointerMove"; x: number; y: number }
  | { kind: "pointerButton"; button: number; pressed: boolean; x: number; y: number }
  | { kind: "wheel"; delta: number; x: number; y: number }
  | {
      kind: "key";
      code: string;
      key: string;
      pressed: boolean;
      ctrl: boolean;
      alt: boolean;
      meta: boolean;
      shift: boolean;
    };

export const rdpApi = {
  profile: desktopHostProfile,
  probe: (sessionId: string, target: RdpConnectionTarget) =>
    invoke<RdpSessionSnapshot>("rdp_probe", { sessionId, target }),
  connect: (request: RdpCredentials) => invoke<RdpSessionSnapshot>("rdp_connect", { request }),
  trustCertificate: (sessionId: string, generation: number, fingerprint: string) =>
    invoke<RdpSessionSnapshot>("rdp_trust_certificate", { sessionId, generation, fingerprint }),
  disconnect: (sessionId: string) => invoke<RdpSessionSnapshot>("rdp_disconnect", { sessionId }),
  close: (sessionId: string) => invoke<void>("rdp_close", { sessionId }),
  session: (sessionId: string) => invoke<RdpSessionSnapshot | null>("rdp_session", { sessionId }),
  frame: async (sessionId: string, generation: number, after: number) =>
    new Uint8Array(await invoke<ArrayBuffer>("rdp_frame", { sessionId, generation, after })),
  input: (sessionId: string, generation: number, request: RdpInputRequest, inputEpoch: number) =>
    invoke<void>("rdp_input", { sessionId, generation, inputEpoch, request }),
};
