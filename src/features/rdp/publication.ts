import { useWorkspace } from "@/store/workspace";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { retainRemoteDesktopTarget } from "@/store/workspace/remoteDesktop";
import { rdpApi } from "@/lib/api/rdp";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import type { WindowModelAppearance } from "@/app/windows/panelReadModels";
import type { RdpWindowModel } from "./NativeRdpPage";

export function startRdpPublication(
  client: PanelWindowClient,
  appearance: () => WindowModelAppearance,
  failure: (error: unknown) => void,
) {
  let disposed = false,
    running = false,
    queued = false;
  const publishers = new Map<string, { id: string; revision: number; encoded?: string }>();
  const refresh = () => {
    if (disposed) return;
    queued = true;
    if (running) return;
    running = true;
    void (async () => {
      try {
        while (queued && !disposed) {
          queued = false;
          const tabs = useWorkspace.getState().tabs.filter((tab) => tab.kind === "rdp" && tab.rdp);
          for (const tab of tabs) {
            if (
              !usePanelWindows.getState().snapshot.rdpViews?.some((view) => view.panelId === tab.id)
            )
              continue;
            const session = await rdpApi.session(tab.id.slice(4));
            if (disposed) return;
            if (session?.target && JSON.stringify(session.target) !== JSON.stringify(tab.rdp))
              retainRemoteDesktopTarget(tab.id.slice(4), session.target);
            let publisher = publishers.get(tab.id);
            if (!publisher) {
              publisher = {
                id: await client.control<string>({ action: "beginModel", panelId: tab.id }),
                revision: 0,
              };
              publishers.set(tab.id, publisher);
            }
            const model: RdpWindowModel = {
              ...appearance(),
              target: session?.target ?? tab.rdp!,
              fromHost: !!tab.hostId,
            };
            const encoded = JSON.stringify(model);
            if (disposed || encoded === publisher.encoded) continue;
            await client.control({
              action: "publishModel",
              panelId: tab.id,
              publisher: publisher.id,
              revision: ++publisher.revision,
              model,
            });
            publisher.encoded = encoded;
          }
          for (const id of publishers.keys())
            if (!tabs.some((tab) => tab.id === id)) publishers.delete(id);
        }
      } catch (error) {
        publishers.clear();
        if (!disposed) failure(error);
      } finally {
        running = false;
      }
    })();
  };
  const stops = [useWorkspace.subscribe(refresh), usePanelWindows.subscribe(refresh)];
  const timer = window.setInterval(refresh, 1500);
  refresh();
  return {
    refresh,
    dispose() {
      disposed = true;
      window.clearInterval(timer);
      for (const stop of stops) stop();
      publishers.clear();
    },
  };
}
