import { useWorkspace } from "@/store/workspace";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import { usePlugins } from "@/store/plugins";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { hostPanelSource } from "../panel/source";
import { hostDetailTabId, hostDetailAllowsMove, useHostDetailRegistrations } from "./registration";
import type { HostDetailModel } from "./model";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import type { WindowModelAppearance } from "@/app/windows/panelReadModels";
export function startHostDetailPublication(
  client: PanelWindowClient,
  appearance: () => WindowModelAppearance,
  failure: (e: unknown) => void,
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
          for (const [tabId, id] of useHostDetailRegistrations.getState().entries) {
            const tab = useWorkspace
              .getState()
              .tabs.find((t) => t.id === tabId && t.kind === "host");
            if (
              !tab ||
              !usePanelWindows.getState().snapshot.hostPages?.some((v) => v.panelId === id)
            )
              continue;
            let publisher = publishers.get(id);
            if (!publisher) {
              publisher = {
                id: await client.control<string>({ action: "beginModel", panelId: id }),
                revision: 0,
              };
              publishers.set(id, publisher);
            }
            const data = hostPanelSource.snapshot(),
              host = data.hosts.find((h) => h.id === tab.hostId) ?? null;
            const model: HostDetailModel = {
              ...appearance(),
              detail: {
                host,
                target: host ? (data.hostTargets[host.id] ?? null) : null,
                groupName: data.groups.find((g) => g.id === host?.groupId)?.name,
                ...(tab.hostEdit ? { returnForEdit: true } : {}),
                allowMove: hostDetailAllowsMove(tab.hostId ?? ""),
              },
            };
            const encoded = JSON.stringify(model);
            if (disposed || publisher.encoded === encoded) continue;
            await client.control({
              action: "publishModel",
              panelId: id,
              publisher: publisher.id,
              revision: ++publisher.revision,
              model,
            });
            publisher.encoded = encoded;
          }
          for (const id of publishers.keys()) if (!hostDetailTabId(id)) publishers.delete(id);
        }
      } catch (e) {
        publishers.clear();
        if (!disposed) failure(e);
      } finally {
        running = false;
        if (queued && !disposed) refresh();
      }
    })();
  };
  const stops = [
    useWorkspace.subscribe(refresh),
    useHosts.subscribe(refresh),
    useSettings.subscribe(refresh),
    usePlugins.subscribe(refresh),
    usePanelWindows.subscribe(refresh),
    useHostDetailRegistrations.subscribe(refresh),
  ];
  refresh();
  return {
    refresh,
    dispose() {
      disposed = true;
      for (const stop of stops) stop();
      publishers.clear();
    },
  };
}
