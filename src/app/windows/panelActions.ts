import { executeSettingsWindowAction } from "@/features/settings/window/actions";
import { executeHostDetailAction } from "@/features/hosts/detail/actions";
import { returnFromRdpWindow } from "@/features/rdp/returnToHost";
import { executeEditorWindowAction } from "@/features/editor/runtime/editorWindowActions";
import { executeFileWindowAction } from "@/features/sftp/runtime/fileWindowActions";
import { executeTerminalWindowAction } from "@/features/terminal/runtime/terminalWindowActions";
import { executePluginListCommand } from "@/features/plugins/panel/actions";
import { executeHostPanelCommand } from "@/features/hosts/panel/execute";
import { reconnectEndedSession } from "@/features/hosts/panel/reconnect";
import { executePreviewWindowAction } from "@/features/sftp/preview/windowActions";
import { createTransferWindowActions } from "@/features/sftp/transfers/transferWindowActions";
import { forwardingStore } from "@/features/forwarding/data/store";
import { forwardingGroupsStore } from "@/features/forwarding/data/groups";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";
import { useKnownHostsSource } from "@/features/settings/knownHosts/source";
import { useOutputSource } from "@/features/output/source";
import { api } from "@/lib/api/ipc";
import { startWindowActions } from "@/lib/panels/native/windowActions";
import { createTaskProjection } from "@/lib/panels/models/taskProjection";
import { clearFinishedBackgroundTasks } from "@/lib/tasks/actions";
import { useSsh } from "@/store/session/ssh";
import { presentError } from "@/lib/api/errors";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";

export function startPanelActions(client: PanelWindowClient, failure: (error: unknown) => void) {
  const tasks = createTaskProjection();
  const transfers = createTransferWindowActions(tasks, () => client.show());
  const executor = startWindowActions(
    client,
    async ({ request, lease }) => {
      switch (request.kind) {
        case "settings":
          return executeSettingsWindowAction(lease, request.command);
        case "hostDetail":
          return executeHostDetailAction(lease, request.command, () => client.show());
        case "rdpReturnToHost":
          return returnFromRdpWindow(lease.panelId, request);
        case "editor":
          return executeEditorWindowAction(lease, request.command, () => client.show());
        case "files":
          return executeFileWindowAction(lease, request.command, () => client.show());
        case "terminal":
          return executeTerminalWindowAction(lease, request.command, () => client.show());
        case "plugins":
          return executePluginListCommand(request.command, () => client.show());
        case "hosts":
          return executeHostPanelCommand(request.command, () => client.show());
        case "preview":
          return executePreviewWindowAction(lease, request);
        case "refreshForwarding":
          forwardingStore.refresh();
          forwardingGroupsStore.refresh();
          return null;
        case "moveForwardingHost":
          useForwardingHosts
            .getState()
            .moveHost(request.dragId, request.targetId, request.position, "flat");
          return null;
        case "transfer":
        case "transferResume":
        case "transferPrompt":
          try {
            return await transfers.execute(lease, request);
          } catch (error) {
            // Keep review/key identifiers machine-readable for the shared
            // prompt; translate only at the originating window.
            if (error && typeof error === "object" && "message" in error)
              throw new Error(String(error.message));
            throw new Error(presentError(error));
          }
        case "refreshKnownHosts":
        case "forgetKnownHost": {
          const source = useKnownHostsSource.getState().source;
          if (!source) throw new Error("panel.window.disposed");
          try {
            if (request.kind === "refreshKnownHosts") await source.refresh();
            else await source.forget(request.entry);
          } catch (error) {
            throw new Error(presentError(error));
          }
          return null;
        }
        case "output": {
          const source = useOutputSource.getState().source;
          if (!source) throw new Error("panel.window.disposed");
          switch (request.operation) {
            case "refresh":
              await source.refresh();
              break;
            case "clear":
              source.clear();
              break;
            case "openLatest":
              await api.openLatestLog();
              break;
            case "openDirectory":
              await api.openLogDir();
              break;
          }
          return null;
        }
        case "copyOutput":
          await api.clipboardWriteText(request.text);
          return null;
        case "task":
          try {
            return await tasks.run(request.key, request.ticket, request.actionId);
          } catch (error) {
            throw new Error(presentError(error));
          }
        case "clearTasks": {
          const errors = await clearFinishedBackgroundTasks();
          return {
            count: errors.length,
            first: errors[0] === undefined ? undefined : presentError(errors[0]).slice(0, 4096),
          };
        }
        case "reconnect":
          await reconnectEndedSession(
            request.sessionId,
            lease.windowId === "main" ? undefined : () => client.show(),
          );
          return null;
        case "disconnect": {
          let failure: unknown,
            failed = false;
          await useSsh.getState().disconnect(request.sessionId, (error) => {
            failed = true;
            failure = error;
          });
          if (failed) throw new Error(presentError(failure));
          return null;
        }
      }
    },
    failure,
  );
  return () => {
    executor.dispose();
    transfers.dispose();
    tasks.dispose();
  };
}
