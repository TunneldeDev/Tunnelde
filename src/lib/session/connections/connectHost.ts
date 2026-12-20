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
export async function connectHostDirectly(host: Host): Promise<void> {
  if (host.protocol === "rdp") {
    useWorkspace
      .getState()
      .openRemoteDesktop({ host: host.host, port: host.port, username: host.username });
    return;
  }
  if (host.protocol === "vnc") {
    useWorkspace.getState().openVncDesktop({ host: host.host, port: host.port });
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
    useDialogs.getState().openConnect(host, "terminal");
    return;
  }
  const session = await useSsh
    .getState()
    .connect({ hostId: host.id, cols: 120, rows: 32 }, (error) =>
      useDialogs.getState().openConnect(host, "terminal", "connect", presentError(error)),
    );
  if (session) useWorkspace.getState().openTerminal(session, { replaceHostPreview: true });
}
