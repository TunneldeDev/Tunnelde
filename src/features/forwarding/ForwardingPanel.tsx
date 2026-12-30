import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { ForwardingPanelView } from "./components/ForwardingPanelView";
import { useForwardingSnapshot } from "./data/store";
import {
  useForwardingSourceIds,
  forwardingSourceTarget,
  importForwardingHostCopies,
  migrateLegacyForwardingSources,
} from "./data/sources";
import { useForwardingHosts } from "./data/hosts";
import { ForwardingHostImportDialog } from "./components/ForwardingHostImportDialog";
import { useHosts } from "@/store/hosts/hosts";
import { useForwardingSessions } from "./data/readScope";
import { presentError } from "@/lib/api/errors";
import { useNavigation } from "@/store/workspace/navigation";
import { openHostEditor } from "@/store/workspace/hostEditor";
import { useWorkspace } from "@/store/workspace";
import { Button } from "@/components/ui/form/Button";
import { forwardingHostActions } from "./hostActions";

/** Main-document owner. Native renderers provide their own host-import route
 * and selected provider services. */
export function ForwardingPanel() {
  const { t } = useTranslation();
  const sourceHosts = useHosts((state) => state.hosts);
  const sourceHostsLoading = useHosts((state) => state.loading && !state.loaded);
  const hosts = useForwardingHosts((state) => state.hosts);
  const moveHost = useForwardingHosts((state) => state.moveHost);
  const hostsLoading = useForwardingHosts((state) => state.loading && !state.loaded);
  const loadForwardingHosts = useForwardingHosts((state) => state.load);
  const sessions = useForwardingSessions();
  const target = useNavigation((state) => state.forwardingTarget);
  const preview = useNavigation((state) => state.sidebarPreview?.view === "forwarding");
  const snapshot = useForwardingSnapshot();
  const importedHostIds = useForwardingSourceIds();
  const [importOpen, setImportOpen] = useState(false);
  const consumedTarget = useRef(0);
  const migratedLegacySources = useRef(false);
  useEffect(() => {
    void loadForwardingHosts();
  }, [loadForwardingHosts]);
  useEffect(() => {
    if (preview || !target || target.revision <= consumedTarget.current || hostsLoading) return;
    const hostId = hosts.some((host) => host.id === target.hostId)
      ? target.hostId
      : forwardingSourceTarget(target.hostId);
    if (!hostId) {
      if (!sourceHosts.some((host) => host.id === target.hostId)) {
        consumedTarget.current = target.revision;
        useNavigation.setState({ forwardingTarget: null });
      }
      return;
    }
    const host = hosts.find((item) => item.id === hostId);
    if (!host) return;
    consumedTarget.current = target.revision;
    useWorkspace.getState().openForwardingHost(host);
    useNavigation.setState({ forwardingTarget: null });
  }, [hosts, hostsLoading, preview, sourceHosts, target]);
  useEffect(() => {
    if (preview || sourceHostsLoading || hostsLoading || migratedLegacySources.current) return;
    migratedLegacySources.current = true;
    void migrateLegacyForwardingSources(sourceHosts);
  }, [hostsLoading, preview, sourceHosts, sourceHostsLoading]);
  const configuredHostIds = useMemo(() => new Set(importedHostIds), [importedHostIds]);
  const sshHosts = useMemo(
    () => sourceHosts.filter((host) => !host.source && (host.protocol ?? "ssh") === "ssh"),
    [sourceHosts],
  );
  const importableHosts = useMemo(
    () => sshHosts.filter((host) => !configuredHostIds.has(host.id)),
    [configuredHostIds, sshHosts],
  );
  const openImport = () => setImportOpen(true);
  const importHosts = async (hostIds: readonly string[]) => {
    const imported = await importForwardingHostCopies(hostIds);
    if (imported.length === 1) useWorkspace.getState().openForwardingHost(imported[0]!);
  };
  return (
    <>
      <ForwardingPanelView
        hosts={hosts}
        hostsLoading={hostsLoading}
        sessions={sessions}
        rules={snapshot.entries ?? []}
        error={snapshot.error ? presentError(snapshot.error) : null}
        onOpenHost={(host) => useWorkspace.getState().openForwardingHost(host)}
        onMoveHost={moveHost}
        hostActions={forwardingHostActions}
        toolbar={
          <>
            <Button
              variant="secondary"
              size="sm"
              leading={<Plus size={13} />}
              onClick={() => openHostEditor(null, null, undefined, "forwarding")}
            >
              {t("sidebar.newHost")}
            </Button>
            <Button
              data-tour="import-forward"
              variant="secondary"
              size="sm"
              leading={<Plus size={13} />}
              onClick={openImport}
            >
              {t("forward.importSshHost")}
            </Button>
          </>
        }
      />
      {importOpen ? (
        <ForwardingHostImportDialog
          hosts={importableHosts}
          onClose={() => setImportOpen(false)}
          onImport={importHosts}
        />
      ) : null}
    </>
  );
}
