import { useTranslation } from "react-i18next";
import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { ForwardingSection } from "./ForwardingSection";
import { ForwardingPanelView } from "./components/ForwardingPanelView";
import { useForwardingSnapshot } from "./data/store";
import { useForwardingGroupsSnapshot } from "./data/groups";
import { importForwardingHost, useForwardingSourceIds } from "./data/sources";
import { ForwardingHostImportDialog } from "./components/ForwardingHostImportDialog";
import { useHosts } from "@/store/hosts/hosts";
import { useForwardingSessions } from "./data/readScope";
import { presentError } from "@/lib/api/errors";
import { useNavigation } from "@/store/workspace/navigation";
import { Button } from "@/components/ui/form/Button";

/** Main-document owner. Native renderers provide their own host-import route
 * and selected provider services. */
export function ForwardingPanel() {
  const { t } = useTranslation();
  const hosts = useHosts((state) => state.hosts);
  const hostsLoading = useHosts((state) => state.loading && !state.loaded);
  const sessions = useForwardingSessions();
  const target = useNavigation((state) => state.forwardingTarget);
  const snapshot = useForwardingSnapshot();
  const groups = useForwardingGroupsSnapshot();
  const importedHostIds = useForwardingSourceIds();
  const [importOpen, setImportOpen] = useState(false);
  const configuredHostIds = useMemo(
    () =>
      new Set([
        ...importedHostIds,
        ...(snapshot.entries ?? []).map((rule) => rule.hostId),
        ...(groups.entries ?? []).map((group) => group.hostId),
        ...(target ? [target.hostId] : []),
      ]),
    [groups.entries, importedHostIds, snapshot.entries, target],
  );
  const sshHosts = useMemo(
    () => hosts.filter((host) => !host.source && (host.protocol ?? "ssh") === "ssh"),
    [hosts],
  );
  const forwardingHosts = useMemo(
    () => sshHosts.filter((host) => configuredHostIds.has(host.id)),
    [configuredHostIds, sshHosts],
  );
  const importableHosts = useMemo(
    () => sshHosts.filter((host) => !configuredHostIds.has(host.id)),
    [configuredHostIds, sshHosts],
  );
  const openImport = () => setImportOpen(true);
  const importHost = (hostId: string) => {
    importForwardingHost(hostId);
    setImportOpen(false);
    useNavigation.getState().showForwarding(hostId, "");
  };
  return (
    <>
      <ForwardingPanelView
        hosts={forwardingHosts}
        hostsLoading={hostsLoading}
        sessions={sessions}
        rules={snapshot.entries ?? []}
        error={snapshot.error ? presentError(snapshot.error) : null}
        target={target}
        renderHost={(host) => <ForwardingSection key={host.id} host={host} />}
        toolbar={
          <Button
            variant="secondary"
            size="sm"
            leading={<Plus size={13} />}
            onClick={openImport}
          >
            {t("forward.importSshHost")}
          </Button>
        }
      />
      {importOpen ? (
        <ForwardingHostImportDialog
          hosts={importableHosts}
          onClose={() => setImportOpen(false)}
          onImport={importHost}
        />
      ) : null}
    </>
  );
}
