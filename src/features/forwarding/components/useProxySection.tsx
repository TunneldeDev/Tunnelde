import { presentError } from "@/lib/api/errors";
import { useDialogs } from "@/store/ui/dialogs";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { proxyApi } from "../data/proxy";
import { useForwardingReadModel } from "../data/readScope";
import type {
  ProxyConnection,
  ProxyGroup,
  ProxyGroupInput,
  ProxyRoute,
  ProxyRuntime,
} from "../model/proxy";
import { parseMatchPorts } from "../model/proxy";
import { useForwardingCaptureGuard } from "../runtime/useForwardingCaptureGuard";
import type { RouteDraft } from "./ProxySection";
export function useProxySection({
  hostId,
  hostName,
  embedded = false,
  onChanged,
}: {
  hostId: string;
  hostName: string;
  embedded?: boolean;
  onChanged?: () => void;
}) {
  const { t } = useTranslation();
  const scoped = useForwardingReadModel();
  const formId = useId();
  const [groups, setGroups] = useState<ProxyGroup[]>([]);
  const [routes, setRoutes] = useState<Record<string, ProxyRoute[]>>({});
  const [runtime, setRuntime] = useState<ProxyRuntime[]>([]);
  const [connections, setConnections] = useState<ProxyConnection[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [groupDraft, setGroupDraft] = useState<ProxyGroupInput | null>(null);
  const [routeDraft, setRouteDraft] = useState<RouteDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useForwardingCaptureGuard("proxy-admission", () => busyRef.current);
  const load = useCallback(async () => {
    // A satellite consumes only its explicit forwarding projection. Proxy
    // administration remains a main-document surface until a scoped action
    // contract exists; never fall through to this document's raw IPC.
    if (scoped) return;
    try {
      const [groupSnapshot, runtimeSnapshot] = await Promise.all([
        proxyApi.groups(hostId),
        proxyApi.runtime(),
      ]);
      const nextGroups = Array.isArray(groupSnapshot) ? groupSnapshot : [];
      const nextRuntime = Array.isArray(runtimeSnapshot) ? runtimeSnapshot : [];
      const entries = await Promise.all(
        nextGroups.map(async (group) => [group.id, await proxyApi.routes(group.id)] as const),
      );
      setGroups(nextGroups);
      setRoutes(
        Object.fromEntries(
          entries.map(([id, snapshot]) => [id, Array.isArray(snapshot) ? snapshot : []]),
        ),
      );
      const live = nextRuntime.filter((item) => item.hostId === hostId);
      setRuntime(live);
      const current = await Promise.all(live.map((item) => proxyApi.connections(item.groupId)));
      setConnections(current.flatMap((snapshot) => (Array.isArray(snapshot) ? snapshot : [])));
      setError(null);
    } catch (cause) {
      setError(presentError(cause));
    }
  }, [hostId, scoped]);

  useEffect(() => {
    if (scoped) return;
    queueMicrotask(() => void load());
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [load, scoped]);
  const run = async (operation: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setFormError(null);
    try {
      await operation();
      await load();
      onChanged?.();
    } catch (cause) {
      const message = presentError(cause);
      setError(message);
      setFormError(message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const saveGroup = () => {
    if (!groupDraft) return;
    const existing = groups.find((group) => group.id === groupDraft.id);
    void run(async () => {
      await proxyApi.saveGroup(groupDraft, existing?.revision);
      setGroupDraft(null);
    });
  };

  if (scoped) return null;
  const saveRoute = () => {
    if (!routeDraft) return;
    const { revision, matchPortInput, ...route } = routeDraft;
    const ports = parseMatchPorts(matchPortInput);
    if (!ports) {
      setFormError(t("proxy.invalidMatchPorts"));
      return;
    }
    const single = ports.length === 1 && typeof ports[0] === "number" ? ports[0] : undefined;
    void run(async () => {
      await proxyApi.saveRoute(
        {
          ...route,
          matchPort: single,
          matchPorts: single === undefined && ports.length ? ports : undefined,
          name: route.name.trim() || route.matchHost.trim(),
          matchHost: route.matchHost.trim(),
          targetHost: route.targetHost.trim(),
        },
        revision,
      );
      setRouteDraft(null);
    });
  };
  const requestRemoveGroup = (group: ProxyGroup) => {
    if (busyRef.current) return;
    const target = { ...group };
    useDialogs.getState().confirm({
      title: t("proxy.deleteGroupTitle"),
      body: t("proxy.deleteGroupBody", { name: target.name }),
      confirmLabel: t("common.delete"),
      danger: true,
      onConfirm: async () => {
        await run(() => proxyApi.removeGroup(target.id, target.revision));
      },
    });
  };
  const requestRemoveRoute = (route: ProxyRoute) => {
    if (busyRef.current) return;
    const target = { ...route };
    useDialogs.getState().confirm({
      title: t("proxy.deleteRouteTitle"),
      body: t("proxy.deleteRouteBody", { name: target.name || target.matchHost }),
      confirmLabel: t("common.delete"),
      danger: true,
      onConfirm: async () => {
        await run(() => proxyApi.removeRoute(target.id, target.revision));
      },
    });
  };
  return {
    hostId,
    hostName,
    embedded,
    t,
    formId,
    groups,
    routes,
    runtime,
    connections,
    busy,
    error,
    groupDraft,
    setGroupDraft,
    routeDraft,
    setRouteDraft,
    formError,
    setFormError,
    load,
    run,
    saveGroup,
    saveRoute,
    requestRemoveGroup,
    requestRemoveRoute,
  };
}
