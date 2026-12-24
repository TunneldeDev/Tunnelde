import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import {
  useWindowViews,
  windowViews,
  type WindowViewRecord,
} from "@/lib/panels/native/windowViews";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { reportError } from "@/lib/diagnostics";
import { toast } from "@/store/ui/toasts";
import { presentError } from "@/lib/api/errors";
import type { ForwardingReadData } from "../data/readModel";
import { ForwardingReadScope } from "../data/readScope";
import { createWindowForwardingOwner } from "../runtime/windowOwner";
import { ForwardingPanelView } from "./ForwardingPanelView";
import { WindowForwardingSection } from "./WindowForwardingSection";
import { Button } from "@/components/ui/form/Button";
import { ForwardingHostImportDialog } from "./ForwardingHostImportDialog";
import { importForwardingHost, useForwardingSourceIds } from "../data/sources";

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
  const [localTarget, setLocalTarget] = useState<{ hostId: string; revision: number } | null>(null);
  const localImportedHostIds = useForwardingSourceIds();
  const { binding, ready } = useWindowForwardingBinding(client, record);
  const forwardingHostIds = useMemo(
    () =>
      new Set([
        ...(data.importedHostIds ?? []),
        ...localImportedHostIds,
        ...(data.rules.entries ?? []).map((rule) => rule.hostId),
        ...(data.groups.entries ?? []).map((group) => group.hostId),
      ]),
    [data.groups.entries, data.importedHostIds, data.rules.entries, localImportedHostIds],
  );
  const sshHosts = useMemo(
    () => data.hosts.filter((host) => !host.source && (host.protocol ?? "ssh") === "ssh"),
    [data.hosts],
  );
  const hosts =
    data.importedHostIds === undefined
      ? sshHosts
      : sshHosts.filter((host) => forwardingHostIds.has(host.id));
  const importableHosts = useMemo(
    () => sshHosts.filter((host) => !forwardingHostIds.has(host.id)),
    [forwardingHostIds, sshHosts],
  );
  const importHost = (hostId: string) => {
    importForwardingHost(hostId);
    setImportOpen(false);
    setLocalTarget({
      hostId,
      revision: Math.max(localTarget?.revision ?? 0, data.target?.revision ?? 0) + 1,
    });
  };
  const target =
    data.target && (!localTarget || data.target.revision > localTarget.revision)
      ? data.target
      : localTarget;
  return (
    <ForwardingReadScope value={data}>
      <ForwardingPanelView
        hosts={hosts}
        hostsLoading={data.hostsLoading}
        sessions={data.sessions}
        rules={data.rules.entries ?? []}
        error={data.rules.error ?? data.groups.error}
        target={target}
        toolbar={
          data.importedHostIds === undefined ? undefined : (
            <Button
              variant="secondary"
              size="sm"
              leading={<Plus size={13} />}
              onClick={() => setImportOpen(true)}
            >
              {t("forward.importSshHost")}
            </Button>
          )
        }
        renderHost={(host) => (
          <WindowForwardingSection
            client={client}
            lease={ready?.lease}
            service={ready?.service}
            owner={binding.owner}
            host={host}
          />
        )}
      />
      {importOpen ? (
        <ForwardingHostImportDialog
          hosts={importableHosts}
          onClose={() => setImportOpen(false)}
          onImport={importHost}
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
