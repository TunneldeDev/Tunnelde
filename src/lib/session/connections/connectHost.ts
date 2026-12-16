import { presentError } from "@/lib/api/errors";
import type { Host } from "@/lib/api/types";
import { useDialogs } from "@/store/ui/dialogs";
import { useSsh } from "@/store/session/ssh";
import { useWorkspace } from "@/store/workspace";

/** The backend verifies the actual server key before authenticating with the vault. */
export async function connectHostDirectly(host: Host): Promise<void> {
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
