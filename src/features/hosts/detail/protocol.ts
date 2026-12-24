import type { HostPanelTarget } from "../panel/protocol";
export type HostDetailOperation =
  | "connect"
  | "processes"
  | "monitor"
  | "sftp"
  | "favorite"
  | "edit"
  | "editRoute"
  | "editRdpSettings"
  | "delete"
  | "duplicate";
export interface HostDetailCommand {
  operation: HostDetailOperation;
  host: HostPanelTarget;
}
