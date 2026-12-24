import type { rdpApi, RdpConnectionTarget, RdpSessionSnapshot } from "@/lib/api/rdp";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import type { WindowViewRecord } from "@/lib/panels/native/windowViews";
import type { RdpViewTarget } from "./windowClient";

export type RdpDesktopApi = Omit<typeof rdpApi, "close">;
export interface RdpPasswordIdentity {
  hostId: string | null;
  host: string;
  port: string;
  username: string;
  domain: string;
}
export const isRdpPasswordReceipt = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
export interface RdpPasswordTransport {
  /** null means no private draft, while "" is an intentionally empty draft. */
  read(identity: RdpPasswordIdentity, receipt?: string): Promise<string | null>;
  /** Every flush replaces the receipt, even if its password is unchanged. */
  write(value: string, identity: RdpPasswordIdentity): Promise<string>;
  isStaged(): boolean;
}
export interface RdpDesktopServices {
  api: RdpDesktopApi;
  password: RdpPasswordTransport;
  retainTarget(sessionId: string, target: RdpConnectionTarget): void;
  returnToHost?(snapshot: RdpSessionSnapshot): Promise<void>;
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
      input: (_id, generation, request, inputEpoch) =>
        client.rdp.input(lease(), generation, request, inputEpoch),
      frame: (_id, generation, after) => client.rdp.frame(lease(), generation, after),
    },
    password: {
      read: (identity, receipt) => client.rdp.readPassword(target(), identity, receipt),
      write: (value, identity) => client.rdp.writePassword(lease(), value, identity),
      isStaged: () => current().staged,
    },
    // Main owns workspace persistence and observes native session targets.
    retainTarget() {},
    async returnToHost({ generation, revision }) {
      await client.action(lease(), { kind: "rdpReturnToHost", generation, revision });
    },
  };
}
