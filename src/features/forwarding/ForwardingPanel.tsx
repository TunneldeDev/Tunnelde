import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDialogs } from "@/store/ui/dialogs";
import { useForwardingColumns } from "./data/sidebarColumns";
import { useSidebarProxies } from "./data/sidebarProxies";
import { useSidebarForwarding } from "./runtime/useSidebarForwarding";
import type { ForwardInfo } from "./model/contract";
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
import { forwardingHostActions } from "./hostActions";

const noRules: readonly ForwardInfo[] = [];

/** Main-document owner. Native renderers provide their own host-import route
 * and selected provider services. */
export function ForwardingPanel() {
  const { t } = useTranslation();
  const sourceHosts = useHosts((state) => state.hosts);
  const sourceHostsLoading = useHosts((state) => state.loading && !state.loaded);
  const hosts = useForwardingHosts((state) => state.hosts);
  const groups = useForwardingHosts((state) => state.groups);
  const activeHostId = useWorkspace((state) => {
    const tab = state.tabs.find((item) => item.id === state.activeId);
    return (
      tab?.forwardingHostId ??
      (tab?.hostEdit?.scope === "forwarding" ? tab.hostEdit.initial?.id : null)
    );
  });
  const controls = useForwardingColumns();
  const moveHost = useForwardingHosts((state) => state.moveHost);
  const hostsLoading = useForwardingHosts((state) => state.loading && !state.loaded);
  const loadForwardingHosts = useForwardingHosts((state) => state.load);
  const sessions = useForwardingSessions();
  const target = useNavigation((state) => state.forwardingTarget);
  const preview = useNavigation((state) => state.sidebarPreview?.view === "forwarding");
  const snapshot = useForwardingSnapshot();
  const rules = snapshot.entries ?? noRules;
  const proxies = useSidebarProxies();
  const batch = useSidebarForwarding(
    hosts,
    rules,
    sessions,
    proxies.error ? undefined : (proxies.entries ?? undefined),
  );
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
        groups={groups}
        activeHostId={activeHostId}
        controls={controls}
        batch={batch}
        rules={rules}
        error={
          snapshot.error || proxies.error ? presentError(snapshot.error ?? proxies.error) : null
        }
        onOpenHost={(host) => useWorkspace.getState().openForwardingHost(host)}
        onMoveHost={moveHost}
        hostActions={forwardingHostActions}
        organize={{
          newHost: (groupId) => openHostEditor(null, groupId ?? null, undefined, "forwarding"),
          importHosts: () => setImportOpen(true),
          newGroup: (parentId, onCreated) =>
            useDialogs.getState().openForwardingGroup(null, parentId, onCreated),
          renameGroup: (group) => useDialogs.getState().openForwardingGroup(group),
          deleteGroup: (group) =>
            useDialogs.getState().confirm({
              title: t("group.deleteTitle"),
              body: t("group.deleteBody", { name: group.name }),
              confirmLabel: t("common.delete"),
              danger: true,
              onConfirm: async () => {
                const store = useForwardingHosts.getState();
                const current = store.groups.find((item) => item.id === group.id);
                if (
                  !current ||
                  current.updatedAt !== group.updatedAt ||
                  current.name !== group.name
                )
                  throw new Error("forward.changed");
                await store.deleteGroup(group.id);
              },
            }),
          moveGroup: useForwardingHosts.getState().moveGroup,
          moveToGroup: useForwardingHosts.getState().moveToGroup,
          toggleFavorite: (id) => {
            const store = useForwardingHosts.getState();
            const host = store.hosts.find((item) => item.id === id);
            if (host) void store.toggleFavorite(host);
          },
        }}
      />
      {batch.dialog}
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
