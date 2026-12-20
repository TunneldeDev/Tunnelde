import type { rdpApi, RdpConnectionTarget } from "@/lib/api/rdp";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import type { WindowViewRecord } from "@/lib/panels/native/windowViews";
import type { RdpViewTarget } from "./windowClient";

export type RdpDesktopApi = Omit<typeof rdpApi, "close">;
export interface RdpPasswordTransport {
  read(): Promise<string>;
  write(value: string): Promise<void>;
}
export interface RdpDesktopServices {
  api: RdpDesktopApi;
  password: RdpPasswordTransport;
  retainTarget(sessionId: string, target: RdpConnectionTarget): void;
}

export function createRdpWindowServices(
  client: PanelWindowClient,
  current: () => WindowViewRecord,
): RdpDesktopServices {
  const target = (): RdpViewTarget => {
    const record = current();
    if (record.failed) throw new Error("panel.window.staleOwner");
    if (record.staged) return { kind: "staged", id: record.key };
    if (!record.lease) throw new Error("panel.window.staleOwner");
    return { kind: "owned", lease: record.lease };
  };
  // Native independently validates document, lease, registration and freeze.
  // Capture flushes private drafts and held input before native prepare.
  const lease = () => {
    const destination = target();
    if (destination.kind !== "owned") throw new Error("panel.window.staleOwner");
    return destination.lease;
  };
  return {
    api: {
      probe: (_id, target) => client.rdp.probe(lease(), target),
      profile: (request) => client.rdp.profile(lease(), request),
      connect: (request) => client.rdp.connect(lease(), request),
      session: () => client.rdp.session(target()),
      trustCertificate: (_id, generation, fingerprint) =>
        client.rdp.trustCertificate(lease(), generation, fingerprint),
      disconnect: () => client.rdp.disconnect(lease()),
      input: (_id, generation, request) => client.rdp.input(lease(), generation, request),
      frame: (_id, generation, after) => client.rdp.frame(lease(), generation, after),
    },
    password: {
      read: () => client.rdp.readPassword(target()),
      write: (value) => client.rdp.writePassword(lease(), value),
    },
    // Main owns workspace persistence and observes native session targets.
    retainTarget() {},
  };
}
