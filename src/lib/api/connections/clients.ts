import type { SerialOptions } from "@/lib/api/types";
import { diagnosticInvoke } from "@/lib/api/diagnosticInvoke";

export type NetworkMethod = "vnc" | "telnet" | "rdp";
export type ExternalMethod = NetworkMethod | "serial";
export type ExternalConnection =
  | { method: NetworkMethod; host: string; port: number }
  | { method: "serial"; device: string; baud: number; options?: SerialOptions };

export interface ConnectionClient {
  name: string;
  installed: boolean;
  devices: string[];
  rates: number[];
}

export const connectionClient = (method: ExternalMethod) =>
  diagnosticInvoke<ConnectionClient>("connection_client", { method });

export const launchConnection = (request: ExternalConnection) =>
  diagnosticInvoke<void>("connection_launch", { request });
