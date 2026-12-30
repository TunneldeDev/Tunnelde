import type { SshSession } from "@/lib/api/types";
import type { WindowModelAppearance } from "@/app/windows/panelReadModels";
import type { TerminalViewPreferences } from "./terminalViewServices";
export interface TerminalWindowModel extends WindowModelAppearance {
  terminal: {
    session: SshSession;
    alias?: string;
    closed: boolean;
    disconnecting: boolean;
    preferences: TerminalViewPreferences;
    providerSelected: boolean;
  };
}
export type TerminalWindowCommand =
  | {
      operation:
        | "disconnect"
        | "openSftp"
        | "openMonitor"
        | "openProcesses"
        | "openHistory"
        | "clipboardRead"
        | "suggestionHistory";
    }
  | { operation: "clipboardWrite"; text: string }
  | { operation: "font"; font: string }
  | { operation: "setAlias"; alias: string }
  | { operation: "recordCommand"; command: string };
