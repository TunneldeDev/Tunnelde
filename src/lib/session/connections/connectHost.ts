import i18n from "@/i18n/i18n";
import { presentError } from "@/lib/api/errors";
import { launchConnection } from "@/lib/api/connections/clients";
import type { Host } from "@/lib/api/types";
import { useDialogs } from "@/store/ui/dialogs";
import { useSsh } from "@/store/session/ssh";
import { useWorkspace } from "@/store/workspace";
import { toast } from "@/store/ui/toasts";

export function externalConnectionRequest(host: Host) {
  const protocol = host.protocol ?? "ssh";
  if (protocol === "ssh" || protocol === "rdp" || protocol === "vnc") return null;
  if (protocol === "serial") {
    return {
      method: "serial" as const,
      device: host.serialDevice ?? host.host,
      baud: host.baudRate ?? 115200,
      options: host.serialOptions ?? undefined,
    };
  }
  return { method: protocol, host: host.host, port: host.port };
}

/** The backend verifies the actual server key before authenticating with the vault. */
export async function connectHostDirectly(
  host: Host,
  after: "terminal" | "sftp" | "monitor" | "processes" = "terminal",
): Promise<void> {
  if (host.protocol === "rdp") {
    useWorkspace
      .getState()
      .openRemoteDesktop({
        host: host.host,
        port: host.port,
        username: host.username,
        ...(!host.source ? { hostId: host.id } : {}),
      });
    return;
  }
  if (host.protocol === "vnc") {
    useWorkspace
      .getState()
      .openVncDesktop({
        host: host.host,
        port: host.port,
        ...(!host.source ? { hostId: host.id } : {}),
        username: host.username,
      });
    return;
  }
  const external = externalConnectionRequest(host);
  if (external) {
    const launch = async () => {
      try {
        await launchConnection(external);
      } catch (error) {
        toast(presentError(error), "error");
      }
    };
    if (external.method === "telnet") {
      useDialogs.getState().confirm({
        title: "Telnet · " + host.name,
        body: i18n.t("connectionMethods.plaintext"),
        confirmLabel: i18n.t("connectionMethods.launch"),
        focusCancel: true,
        onConfirm: launch,
      });
    } else await launch();
    return;
  }
  if (host.source) {
    await new Promise<void>((resolve) =>
      useDialogs.getState().openConnect(host, after, "connect", undefined, resolve),
    );
    return;
  }
  if (after === "monitor") {
    const existing = useSsh.getState().sessions.find(
      (item) =>
        item.hostId === host.id && item.purpose !== "forwarding" && item.purpose !== "mounts",
    );
    if (existing) {
      useWorkspace.getState().openMonitor(existing);
      return;
    }
  }
  let prompt: Promise<void> | undefined;
  const session = await useSsh
    .getState()
    .connect(
      {
        hostId: host.id,
        background: after === "monitor",
        purpose: after === "monitor" ? "monitor" : undefined,
        cols: 120,
        rows: 32,
      },
      (error) => {
        prompt = new Promise<void>((resolve) =>
          useDialogs.getState().openConnect(host, after, "connect", presentError(error), resolve),
        );
      },
    );
  if (!session) {
    await prompt;
    return;
  }
  const workspace = useWorkspace.getState();
  if (after === "sftp") workspace.openSftp(session);
  else if (after === "monitor") workspace.openMonitor(session);
  else if (after === "processes") workspace.openProcesses(session);
  else workspace.openTerminal(session, { replaceHostPreview: true });
}
