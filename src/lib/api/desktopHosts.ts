import { diagnosticInvoke } from "./diagnosticInvoke";
import type { RdpDisplay } from "@/features/rdp/display";
import type { Host } from "./types";

export type RdpCursorMode = "remote" | "local" | "both";

/** Private login transport; neither password nor this result belongs in models. */
export interface DesktopHostTarget {
  hostId: string;
  protocol: "rdp" | "vnc";
  host: string;
  port: number;
  username: string;
}
export interface DesktopHostOptions {
  domain: string;
  display: RdpDisplay;
  fit?: boolean;
  colorDepth?: 16 | 32;
  redirectPrinters?: boolean;
  clipboardSync?: boolean;
  connectionSpeed?: "modem" | "broadband" | "lan";
  bitmapCache?: boolean;
  desktopComposition?: boolean;
  customWidth?: number;
  customHeight?: number;
  applicationShortcuts?: boolean;
  cursorMode?: RdpCursorMode;
}
export interface DesktopHostProfile {
  remembered?: boolean;
  password: string | null;
  options: DesktopHostOptions;
}

export function matchesSavedDesktopTarget(target: DesktopHostTarget, host: Host | undefined) {
  return Boolean(
    host &&
    !host.source &&
    host.id === target.hostId &&
    host.protocol === target.protocol &&
    host.host === target.host &&
    host.port === target.port &&
    host.username === target.username,
  );
}

export type DesktopHostRequest =
  | { action: "inspect"; target: DesktopHostTarget }
  | { action: "load"; target: DesktopHostTarget }
  | {
      action: "saveDefaults";
      target: DesktopHostTarget;
      previous: DesktopHostOptions;
      options: DesktopHostOptions;
    }
  | { action: "saveCredential"; target: DesktopHostTarget; domain: string; password: string }
  | { action: "forgetCredential"; target: DesktopHostTarget; domain: string };
export function desktopHostProfile(request: DesktopHostRequest) {
  return diagnosticInvoke<DesktopHostProfile>("desktop_host_profile", { request });
}
