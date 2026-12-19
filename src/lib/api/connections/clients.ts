import type { SerialOptions } from "@/lib/api/types";
import { diagnosticInvoke } from "@/lib/api/diagnosticInvoke";

export type NetworkMethod = "ssh" | "vnc" | "telnet" | "rdp";
export type ExternalMethod = NetworkMethod | "serial";
export type ExternalConnection =
  | { method: NetworkMethod; host: string; port: number }
  | { method: "serial"; device: string; baud: number; options?: SerialOptions };

export interface ConnectionClient {
  name: string;
  installed: boolean;
  selected: boolean;
  path: string | null;
  devices: string[];
  rates: number[];
}

export type ClientAction = "detect" | "choose" | "automatic" | "install";
export interface ClientSettings {
  client: ConnectionClient;
  source: string;
  manual: boolean;
  started: boolean;
}

export const connectionClientSettings = (method: ExternalMethod, action: ClientAction) =>
  diagnosticInvoke<ClientSettings>("connection_client_settings", { method, action });

export const connectionClient = (method: ExternalMethod) =>
  diagnosticInvoke<ConnectionClient>("connection_client", { method });

export const launchConnection = (request: ExternalConnection) =>
  diagnosticInvoke<void>("connection_launch", { request });
