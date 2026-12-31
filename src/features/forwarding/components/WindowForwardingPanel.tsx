import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import {
  useWindowViews,
  windowViews,
  type WindowViewRecord,
} from "@/lib/panels/native/windowViews";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { usePanelViewState } from "@/lib/panels/state/viewState";
import { reportError } from "@/lib/diagnostics";
import { toast } from "@/store/ui/toasts";
import { presentError } from "@/lib/api/errors";
import type { ForwardingReadData } from "../data/readModel";
import { connectionPromptHost } from "@/features/connect/prompt";
import { ForwardingReadScope } from "../data/readScope";
import { createWindowForwardingOwner } from "../runtime/windowOwner";
import { ForwardingPanelView } from "./ForwardingPanelView";
import { WindowForwardingSection } from "./WindowForwardingSection";
import { Button } from "@/components/ui/form/Button";
import { ForwardingHostImportDialog } from "./ForwardingHostImportDialog";
import { importForwardingHostCopies, useForwardingSourceIds } from "../data/sources";
import { forwardingSelection } from "../model/viewState";

/** View-only production composition. NativePanelView owns surrounding capture /
 * interaction state. This does not itself admit forwarding handoff/discovery. */
export function WindowForwardingPanel({
  client,
  record,
  data,
}: {
  client: PanelWindowClient;
  record: WindowViewRecord;
  data: ForwardingReadData;
}) {
  const { t } = useTranslation();
  const [importOpen, setImportOpen] = useState(false);
  const [selection, setSelection] = usePanelViewState(
    "forwarding-selection",
    { hostId: null as string | null, targetRevision: 0 },
    forwardingSelection,
  );
  const [localHosts, setLocalHosts] = useState<ForwardingReadData["hosts"]>([]);
  const importedHostIds = useForwardingSourceIds();
  const { binding, ready } = useWindowForwardingBinding(client, record);
  const sshHosts = useMemo(
    () =>
      (data.sourceHosts ?? []).filter((host) => !host.source && (host.protocol ?? "ssh") === "ssh"),
    [data.sourceHosts],
  );
  const pendingHosts = useMemo(
    () => localHosts.filter((local) => !data.hosts.some((host) => host.id === local.id)),
    [data.hosts, localHosts],
  );
  // Once observed by the coordinator, a copy follows its updates and removals.
  if (pendingHosts.length !== localHosts.length) setLocalHosts(pendingHosts);
  const hosts = useMemo(() => [...data.hosts, ...pendingHosts], [data.hosts, pendingHosts]);
  const importableHosts = useMemo(
    () => sshHosts.filter((host) => !importedHostIds.includes(host.id)),
    [importedHostIds, sshHosts],
  );
  useEffect(() => {
    if (!data.target || data.target.revision <= selection.targetRevision) return;
    if (hosts.some((host) => host.id === data.target?.hostId))
      setSelection({ hostId: data.target.hostId, targetRevision: data.target.revision });
  }, [data.target, hosts, selection.targetRevision, setSelection]);
  const importHosts = async (hostIds: readonly string[]) => {
    const imported = await importForwardingHostCopies(hostIds, (host) => {
      const displayHost = connectionPromptHost(host);
      setLocalHosts((current) => [...current.filter((item) => item.id !== host.id), displayHost]);
    });
    if (imported.length === 1)
      setSelection({ hostId: imported[0]!.id, targetRevision: selection.targetRevision });
  };
  const selectedHost = hosts.find((host) => host.id === selection.hostId) ?? null;
  return (
    <ForwardingReadScope value={data}>
      {selectedHost ? (
        <div className="forwarding-panel__detail">
          <Button
            variant="ghost"
            size="sm"
            leading={<ArrowLeft size={14} />}
            onClick={() => setSelection({ hostId: null, targetRevision: selection.targetRevision })}
          >
            {t("forward.backToHosts")}
          </Button>
          <WindowForwardingSection
            client={client}
            lease={ready?.lease}
            service={ready?.service}
            owner={binding.owner}
            host={selectedHost}
          />
        </div>
      ) : (
        <ForwardingPanelView
          hosts={hosts}
          hostsLoading={data.hostsLoading}
          sessions={data.sessions}
          rules={data.rules.entries ?? []}
          error={data.rules.error ?? data.groups.error}
          onOpenHost={(host) =>
            setSelection({ hostId: host.id, targetRevision: selection.targetRevision })
          }
          onMoveHost={
            ready
              ? (dragId, targetId, position) => {
                  try {
                    binding.owner.check(true);
                    void client
                      .action(ready.lease, {
                        kind: "moveForwardingHost",
                        dragId,
                        targetId,
                        position,
                      })
                      .catch((error) => toast(presentError(error), "error"));
                  } catch (error) {
                    toast(presentError(error), "error");
                  }
                }
              : undefined
          }
          toolbar={
            <Button
              variant="secondary"
              size="sm"
              leading={<Plus size={13} />}
              onClick={() => setImportOpen(true)}
            >
              {t("forward.importSshHost")}
            </Button>
          }
        />
      )}
      {importOpen ? (
        <ForwardingHostImportDialog
          hosts={importableHosts}
          onClose={() => setImportOpen(false)}
          onImport={importHosts}
        />
      ) : null}
    </ForwardingReadScope>
  );
}

/** Shared native owner lifecycle for forwarding and full host-detail pages. */
export function useWindowForwardingBinding(client: PanelWindowClient, record: WindowViewRecord) {
  const [binding] = useState(() => {
    const views = windowViews();
    return createWindowForwardingOwner(client, record, {
      current() {
        if (!views || windowViews() !== views || views.client !== client) return undefined;
        return useWindowViews.getState().entries.get(record.panelId);
      },
      frozen() {
        const state = usePanelWindows.getState();
        return (
          !state.available ||
          state.windowId !== client.windowId ||
          state.snapshot.transfers.some(({ offer }) => offer.lease.panelId === record.panelId) ||
          !!state.snapshot.interruptions?.some((item) => item.panelId === record.panelId)
        );
      },
      refresh() {
        const current = useWindowViews.getState().entries.get(record.panelId);
        if (!current?.lease || current.staged || current.controller !== record.controller)
          throw new Error("panel.window.staleOwner");
        void client.action(current.lease, { kind: "refreshForwarding" }).catch((error) => {
          reportError("panels.forwarding", "nativeRefresh", error);
          toast(presentError(error), "error");
        });
      },
      report: (error) => reportError("panels.forwarding", "nativeActions", error),
    });
  });
  const active = useSyncExternalStore(binding.subscribe, binding.snapshot);
  const lease = record.staged ? undefined : record.lease;
  const panelId = lease?.panelId,
    windowId = lease?.windowId,
    generation = lease?.generation;
  useLayoutEffect(
    () =>
      binding.start(
        panelId && windowId && generation !== undefined
          ? { panelId, windowId, generation }
          : undefined,
      ),
    [binding, panelId, windowId, generation],
  );
  const ready =
    active &&
    lease &&
    active.lease.panelId === lease.panelId &&
    active.lease.windowId === lease.windowId &&
    active.lease.generation === lease.generation
      ? active
      : undefined;
  return { binding, ready };
}
