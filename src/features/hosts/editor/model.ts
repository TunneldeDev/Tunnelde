import type { AuthMethod, Host, HostProtocol, SerialOptions } from "@/lib/api/types";
import { defaultPorts, defaultSerial } from "./HostProtocolFields";
export interface HostFormState {
  name: string;
  protocol: HostProtocol;
  host: string;
  port: string;
  username: string;
  authMethod: AuthMethod;
  groupId: string;
  keyPath: string;
  keyContent: string;
  serialDevice: string;
  baudRate: string;
  serialOptions: SerialOptions;
  favorite: boolean;
  tags: string[];
  note: string;
  color: string | null;
}

export const EMPTY: HostFormState = {
  name: "",
  protocol: "ssh",
  host: "",
  port: defaultPorts.ssh,
  username: "",
  authMethod: "password",
  groupId: "",
  keyPath: "",
  keyContent: "",
  serialDevice: "",
  baudRate: "115200",
  serialOptions: defaultSerial,
  favorite: false,
  tags: [],
  note: "",
  color: null,
};

export function newHostForm(groupId?: string | null, protocol: HostProtocol = "ssh"): HostFormState {
  return { ...EMPTY, groupId: groupId ?? "", protocol, port: defaultPorts[protocol] };
}

export function fromHost(host: Host): HostFormState {
  return {
    name: host.name,
    protocol: host.protocol ?? "ssh",
    host: host.protocol === "serial" ? "" : host.host,
    port: String(host.port),
    username: host.username,
    authMethod: host.authMethod,
    groupId: host.source ? "" : (host.groupId ?? ""),
    keyPath: host.keyPath ?? "",
    keyContent: "",
    serialDevice: host.serialDevice ?? "",
    serialOptions: host.serialOptions ?? defaultSerial,
    baudRate: String(host.baudRate ?? 115200),
    favorite: !host.source && host.favorite,
    tags: host.tags,
    note: host.note ?? "",
    color: host.color,
  };
}
