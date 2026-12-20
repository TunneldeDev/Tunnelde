import { createReviewedConnection } from "@/lib/api/connections/review";
import { translateError } from "@/lib/api/errors";
import type { Host, SshSession } from "@/lib/api/types";
import { useSsh } from "@/store/session/ssh";
import { useWorkspace } from "@/store/workspace";
import type { HostPanelData } from "../panel/projection";
import { hostPanelSource } from "../panel/source";

export interface ServerRow {
  host: Host;
  revision: string;
  group?: string;
  sessions: SshSession[];
  busy: "connecting" | "disconnecting" | null;
}

export function serverEndpoint(host: Host) {
  const address =
    host.host.includes(":") && !host.host.startsWith("[") ? `[${host.host}]` : host.host;
  return `${address}:${host.port}`;
}

export function serverAddress({ host }: Pick<ServerRow, "host">) {
  return `${host.username ? host.username + "@" : ""}${serverEndpoint(host)}`;
}

export type ServerAction = "connect" | "disconnect";
export interface ServerBatch {
  action: ServerAction;
  rows: readonly ServerRow[];
}

export type ServerResult =
  | { state: "running" | "stopped" | "success" }
  | { state: "failed"; reason: string; closed: number };

// Native SSH sets purpose for dedicated forwarding, mount and proxy connections.
// Only ordinary terminal and background sessions belong in this overview.
function ordinary(session: SshSession) {
  return session.purpose == null;
}

export function serverRows(
  data: HostPanelData,
  sessions: readonly SshSession[],
  disconnecting: readonly string[],
): ServerRow[] {
  const groups = new Map(data.groups.map((group) => [group.id, group.name]));
  const connecting = new Set(data.connecting);
  const closing = new Set(disconnecting);
  const byHost = new Map<string, SshSession[]>();
  for (const session of sessions) {
    if (!ordinary(session)) continue;
    const list = byHost.get(session.hostId) ?? [];
    list.push(session);
    byHost.set(session.hostId, list);
  }
  return data.hosts
    .filter((host) => !host.source && (host.protocol ?? "ssh") === "ssh")
    .map((host) => {
      const live = byHost.get(host.id) ?? [];
      return {
        host,
        revision: data.hostTargets[host.id]!.revision,
        group: host.groupId ? groups.get(host.groupId) : undefined,
        sessions: live,
        busy: connecting.has(host.id)
          ? "connecting"
          : live.some((session) => closing.has(session.id))
            ? "disconnecting"
            : null,
      };
    });
}

export function checkHost({ host, revision }: ServerRow) {
  const current = hostPanelSource.snapshot().hostTargets[host.id];
  if (
    host.source ||
    (host.protocol ?? "ssh") !== "ssh" ||
    !current ||
    current.revision !== revision
  )
    throw new Error("ssh.connectionChanged");
}

async function connect(row: ServerRow) {
  checkHost(row);
  const hostId = row.host.id;
  const ssh = useSsh.getState();
  if (
    row.sessions.length ||
    ssh.connectingHostIds.includes(hostId) ||
    ssh.sessions.some((session) => session.hostId === hostId && ordinary(session))
  )
    throw new Error("ssh.sessionBusy");

  // Use the same native destination and trust checks as the single-host prompt.
  // Never collect passwords or approve an unfamiliar key for a whole batch.
  const reviewed = createReviewedConnection(row.host);
  let failure: unknown;
  const session = await ssh.connect(
    { hostId, cols: 120, rows: 32 },
    (error) => {
      failure = error;
    },
    { key: reviewed.key, connect: reviewed.connect },
  );
  if (!session) throw failure ?? new Error("error.generic");
  useWorkspace.getState().openTerminal(session);
}

async function disconnect(row: ServerRow): Promise<ServerResult> {
  let closed = 0;
  const errors = new Set<string>();
  // A host occupies one worker, even when it has many sessions. Only the IDs
  // shown at review time may be closed, including after a partial failure.
  for (const target of row.sessions) {
    try {
      checkHost(row);
      const ssh = useSsh.getState();
      const current = ssh.sessions.find((session) => session.id === target.id);
      if (
        !current ||
        current.hostId !== row.host.id ||
        !ordinary(current) ||
        current.connectedAt !== target.connectedAt ||
        current.address !== target.address
      )
        throw new Error("ssh.sessionMissing");
      if (ssh.disconnectingSessionIds.includes(target.id)) throw new Error("ssh.sessionBusy");
      let failure: string | undefined;
      await ssh.disconnect(target.id, (error) => {
        failure = translateError(error);
      });
      if (failure !== undefined) errors.add(failure);
      else closed++;
    } catch (error) {
      errors.add(translateError(error));
    }
  }
  return errors.size
    ? { state: "failed", reason: [...errors].join(" · "), closed }
    : { state: "success" };
}

export async function runServerBatch(
  batch: ServerBatch,
  publish: (revision: string, result: ServerResult) => void,
  signal: AbortSignal,
) {
  let next = 0;
  async function work() {
    while (next < batch.rows.length) {
      const row = batch.rows[next++]!;
      if (signal.aborted) {
        publish(row.revision, { state: "stopped" });
        continue;
      }
      publish(row.revision, { state: "running" });
      try {
        if (batch.action === "connect") {
          await connect(row);
          publish(row.revision, { state: "success" });
        } else {
          publish(row.revision, await disconnect(row));
        }
      } catch (error) {
        publish(row.revision, { state: "failed", reason: translateError(error), closed: 0 });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, batch.rows.length) }, work));
}
