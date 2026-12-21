import { diagnosticInvoke } from "./diagnosticInvoke";
import type { RdpDisplay } from "@/features/rdp/display";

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
  password: string | null;
  options: DesktopHostOptions;
}
export type DesktopHostRequest =
  | { action: "load"; target: DesktopHostTarget }
  | { action: "save"; target: DesktopHostTarget; password?: string; options: DesktopHostOptions };
export function desktopHostProfile(request: DesktopHostRequest) {
  return diagnosticInvoke<DesktopHostProfile>("desktop_host_profile", { request });
}
