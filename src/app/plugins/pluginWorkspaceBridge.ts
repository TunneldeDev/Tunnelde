import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { domainEvents } from "@/lib/events/domain";
import { nativeEvents } from "@/lib/events/native";
import { createSubscriptionGroup } from "@/lib/events/bus";
import i18n from "@/i18n/i18n";
import { api } from "@/lib/api/ipc";
import { closeTab } from "@/lib/session/workspace/tabActions";
import { sidebarTabId, sidebarViewOf } from "@/lib/session/workspace/sidebarDock";
import { useDialogs } from "@/store/ui/dialogs";
import { useEditors } from "@/store/editors";
import { useHosts } from "@/store/hosts/hosts";
import { sourceHosts, type HostSourcesSnapshot } from "@/lib/hosts/sources";
import { usePlugins } from "@/store/plugins";
import { useSsh } from "@/store/session/ssh";
import { toast } from "@/store/ui/toasts";
import { useWorkspace, type PageKind } from "@/store/workspace";
import { useQuickAccess } from "@/store/quickAccess";
import { runEditorRequest } from "@/app/plugins/editorRequests";
import { runFileBrowserRequest } from "@/app/plugins/fileBrowserRequests";
import { runFilePreviewRequest } from "@/app/plugins/filePreviewRequests";
import { projectPluginWorkspace } from "@/lib/plugins/workspace/workspace";
import { pluginMessage, pluginConfirmation } from "@/lib/plugins/workspace/ui";
import { isIpcError } from "@/lib/api/types";
import { storageLocationReview } from "@/app/plugins/storageLocationRequests";
import { storageRecoveryReview } from "@/app/plugins/storageRecoveryRequests";
import { profileActivationReview } from "@/app/plugins/profileActivationRequests";
import { reconcileStorageMetadata } from "@/app/plugins/storageReconciliation";

export interface PluginWorkspaceRequest {
  requestId: string;
  pluginId: string;
  method: string;
  params: Record<string, unknown>;
}

const PAGES: PageKind[] = ["welcome", "settings", "about", "updates", "knownHosts"];
function text(params: Record<string, unknown>, key: string, limit = 1024): string {
  const value = params[key];
  if (typeof value !== "string" || !value || value.length > limit || value.includes("\0"))
    throw new Error(`invalid:${key}`);
  return value;
}
function optionalText(params: Record<string, unknown>, key: string): string | undefined {
  return params[key] == null ? undefined : text(params, key);
}
function sidebar(params: Record<string, unknown>) {
  const view = text(params, "view");
  const result = sidebarViewOf(sidebarTabId(view as Parameters<typeof sidebarTabId>[0]));
  if (!result) throw new Error("invalid:view");
  return result;
}
const authorize = (requestId: string) => invoke<void>("plugin_workspace_authorize", { requestId });
const pendingConfirmations = new Map<string, () => void>();

/** Read current state; never use the persisted, potentially delayed tab snapshot. */
export function pluginWorkspaceSnapshot() {
  const { tabs, panes, activeId, activePaneId, layout } = useWorkspace.getState();
  return projectPluginWorkspace({ tabs, panes, activeId, activePaneId, layout });
}

export async function runPluginWorkspaceRequest(
  request: PluginWorkspaceRequest,
  signal?: AbortSignal,
): Promise<unknown> {
  const authorizeRequest = async () => {
    if (signal?.aborted) throw new Error("requestCancelled");
    await authorize(request.requestId);
    if (signal?.aborted) throw new Error("requestCancelled");
  };
  await authorizeRequest();
  const { method, params } = request;
  if (method.startsWith("editor.")) return runEditorRequest(method, params, authorizeRequest);
  if (method.startsWith("fileBrowser."))
    return runFileBrowserRequest(method, params, authorizeRequest);
  if (method.startsWith("filePreview."))
    return runFilePreviewRequest(method, params, authorizeRequest);
  const workspace = useWorkspace.getState();
  switch (method) {
    case "__frontend.command": {
      const plugin = usePlugins.getState().items.find((item) => item.id === request.pluginId);
      if (!plugin) throw new Error("plugin.notFound");
      if (!plugin.runtimeId || plugin.runtimeId !== text(params, "runtimeId"))
        throw new Error("pluginSecurity.changed");
      const { frontendRuntime } = await import("@/lib/extensions/frontendRuntime");
      return frontendRuntime.run(
        plugin,
        text(params, "command"),
        (params.input ?? {}) as Record<string, unknown>,
        signal,
      );
    }
    // Panel metadata/presentation is handled by native workbench routing. Never
    // replay it against this coordinator's stores for a satellite-owned panel.
    case "workspace.snapshot":
      return pluginWorkspaceSnapshot();
    case "workspace.showQuickAccess": {
      const query = params.query ?? ">";
      if (typeof query !== "string" || query.length > 512 || query.includes("\0"))
        throw new Error("invalid:query");
      await authorizeRequest();
      useQuickAccess.getState().show(query);
      break;
    }
    case "workspace.setPaneLocked": {
      const paneId = text(params, "paneId");
      if (typeof params.locked !== "boolean") throw new Error("invalid:locked");
      const pane = workspace.panes.find((item) => item.id === paneId);
      if (!pane) throw new Error("pane.notFound");
      await authorizeRequest();
      if (!!pane.locked !== params.locked) workspace.togglePaneLock(paneId);
      break;
    }
    case "workspace.resizeSplits": {
      const value = params.ratios;
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("invalid:ratios");
      const entries = Object.entries(value);
      if (!entries.length || entries.length > 32) throw new Error("invalid:ratios");
      const ids = new Set<string>();
      const visit = (node: typeof workspace.layout) => {
        if (node.kind !== "split") return;
        ids.add(node.id);
        visit(node.first);
        visit(node.second);
      };
      visit(workspace.layout);
      for (const [id, ratio] of entries) {
        if (!ids.has(id)) throw new Error("split.notFound");
        if (typeof ratio !== "number" || !Number.isFinite(ratio) || ratio < 0.1 || ratio > 0.9)
          throw new Error("invalid:ratio");
      }
      await authorizeRequest();
      workspace.resizeSplits(Object.fromEntries(entries));
      break;
    }
    case "workspace.resizeSplit": {
      const splitId = text(params, "splitId"),
        ratio = params.ratio;
      if (typeof ratio !== "number" || !Number.isFinite(ratio) || ratio < 0.1 || ratio > 0.9)
        throw new Error("invalid:ratio");
      const contains = (layout: typeof workspace.layout): boolean =>
        layout.kind === "split" &&
        (layout.id === splitId || contains(layout.first) || contains(layout.second));
      if (!contains(workspace.layout)) throw new Error("split.notFound");
      await authorizeRequest();
      workspace.resizeSplit(splitId, ratio);
      break;
    }
    case "workspace.openPage": {
      const kind = text(params, "kind");
      const page = PAGES.find((item) => item === kind);
      if (!page) throw new Error("invalid:kind");
      await authorizeRequest();
      workspace.openPage(page, { preview: false });
      break;
    }
    case "workspace.openHost": {
      const hostId = text(params, "hostId");
      if (hostId.startsWith("source:")) {
        const discovered = await invoke<HostSourcesSnapshot>("plugin_host_sources_snapshot");
        await authorizeRequest();
        const hosts = sourceHosts(discovered);
        const host = hosts.find((item) => item.id === hostId);
        if (!host) throw new Error("plugin.hostSources.unavailable");
        await authorizeRequest();
        useHosts.getState().setSourceHosts(hosts);
        useWorkspace.getState().openHost(host, { preview: false });
        break;
      }
      const snapshot = await api.hostsSnapshot();
      await authorizeRequest();
      const host = snapshot.hosts.find((item) => item.id === hostId);
      if (!host) throw new Error("host.notFound");
      await authorizeRequest();
      useHosts.setState((state) => ({
        groups: snapshot.groups,
        hosts: [...snapshot.hosts, ...state.hosts.filter((item) => item.source)],
        loaded: true,
      }));
      useWorkspace.getState().openHost(host, { preview: false });
      break;
    }
    case "workspace.openTerminal":
    case "workspace.openFiles": {
      const sessionId = text(params, "sessionId");
      const sessions = await api.sshSessions();
      await authorizeRequest();
      const session = sessions.find((item) => item.id === sessionId);
      if (!session) throw new Error("ssh.sessionMissing");
      if (method === "workspace.openTerminal" && session.terminal === false)
        throw new Error("ssh.terminalUnavailable");
      await authorizeRequest();
      useSsh.setState({ sessions });
      if (method === "workspace.openTerminal") useWorkspace.getState().openTerminal(session);
      else useWorkspace.getState().openSftp(session);
      break;
    }
    case "workspace.openSidebar": {
      const view = sidebar(params);
      await authorizeRequest();
      workspace.openSidebar(view);
      break;
    }
    case "workspace.returnSidebar": {
      const view = sidebar(params);
      await authorizeRequest();
      workspace.returnSidebar(view);
      break;
    }
    case "workspace.activate": {
      const tabId = text(params, "tabId");
      if (!workspace.tabs.some((tab) => tab.id === tabId)) throw new Error("tab.notFound");
      await authorizeRequest();
      workspace.activate(tabId);
      break;
    }
    case "workspace.close": {
      const tabId = text(params, "tabId");
      const tab = workspace.tabs.find((item) => item.id === tabId);
      if (!tab) throw new Error("tab.notFound");
      const dirty =
        !!tab.hostEdit?.dirty || (tab.kind === "editor" && useEditors.getState().isDirty(tabId));
      if (dirty && useDialogs.getState().dialog.kind !== "none") throw new Error("dialog.busy");
      await authorizeRequest();
      closeTab(tab);
      const remaining = useWorkspace.getState().tabs.find((item) => item.id === tabId);
      return {
        closed: !remaining || remaining.hidden === true,
        pendingConfirmation: dirty,
      };
    }
    case "workspace.split": {
      const tabId = text(params, "tabId"),
        direction = text(params, "direction");
      const position = optionalText(params, "position") ?? "after";
      const target = optionalText(params, "targetPaneId");
      if (direction !== "row" && direction !== "column") throw new Error("invalid:direction");
      if (position !== "before" && position !== "after") throw new Error("invalid:position");
      if (!workspace.tabs.some((tab) => tab.id === tabId)) throw new Error("tab.notFound");
      if (target && target !== "root" && !workspace.panes.some((pane) => pane.id === target))
        throw new Error("pane.notFound");
      await authorizeRequest();
      workspace.splitTab(tabId, direction, position, target);
      break;
    }
    case "workspace.move": {
      const tabId = text(params, "tabId"),
        paneId = text(params, "paneId");
      const before = optionalText(params, "beforeTabId");
      if (!workspace.tabs.some((tab) => tab.id === tabId)) throw new Error("tab.notFound");
      const pane = workspace.panes.find((item) => item.id === paneId);
      if (!pane || (before && !pane.tabIds.includes(before))) throw new Error("pane.notFound");
      await authorizeRequest();
      workspace.moveTab(tabId, paneId, before);
      break;
    }
    case "ui.showMessage": {
      const { message, kind } = pluginMessage(params);
      const name =
        usePlugins.getState().items.find((plugin) => plugin.id === request.pluginId)?.name ??
        request.pluginId;
      toast(`${i18n.t("pluginApi.messageTitle", { name })}: ${message}`, kind);
      return null;
    }
    case "ui.confirm":
      return confirmPlugin(request.requestId, request.pluginId, pluginConfirmation(params));
    case "__mounts.forceUnmount":
      return confirmPlugin(request.requestId, request.pluginId, pluginConfirmation(params), true);
    case "profiles.activate":
      return confirmPlugin(request.requestId, request.pluginId, profileActivationReview(params));
    case "storage.recovery.request":
      return confirmPlugin(request.requestId, request.pluginId, storageRecoveryReview(params));
    case "storage.locations.schedule":
    case "storage.locations.cancel":
      return confirmPlugin(
        request.requestId,
        request.pluginId,
        storageLocationReview(method, params),
      );
    default:
      throw new Error("unknownMethod");
  }
  return pluginWorkspaceSnapshot();
}

function confirmPlugin(
  requestId: string,
  pluginId: string,
  message: string,
  forceUnmount = false,
): Promise<boolean> {
  if (useDialogs.getState().dialog.kind !== "none") throw new Error("dialog.busy");
  const name =
    usePlugins.getState().items.find((plugin) => plugin.id === pluginId)?.name ?? pluginId;
  return new Promise((resolve) => {
    let complete = false;
    let unsubscribe = () => {};
    const finish = (value: boolean) => {
      if (complete) return;
      complete = true;
      pendingConfirmations.delete(requestId);
      window.clearTimeout(timer);
      unsubscribe();
      const current = useDialogs.getState().dialog;
      if (current.kind === "confirm" && current.onConfirm === accept) useDialogs.getState().close();
      resolve(value);
    };
    const accept = () => finish(true);
    const cancel = () => finish(false);
    const timer = window.setTimeout(cancel, 55_000);
    // Register cancellation before publishing; synchronous subscribers may
    // dispose the bridge, replace the dialog or respond immediately.
    pendingConfirmations.set(requestId, cancel);
    useDialogs.getState().confirm({
      title: i18n.t("pluginApi.confirmTitle", { name }),
      body: message,
      preformatted: true,
      danger: forceUnmount,
      focusCancel: forceUnmount,
      confirmLabel: i18n.t(forceUnmount ? "mounts.forceUnmountConfirm" : "pluginApi.confirm"),
      onConfirm: accept,
    });
    if (complete) return;
    const dialog = useDialogs.getState().dialog;
    if (dialog.kind !== "confirm" || dialog.onConfirm !== accept) {
      cancel();
      return;
    }
    unsubscribe = useDialogs.subscribe((state) => {
      if (state.dialog !== dialog) finish(false);
    });
  });
}

async function refreshPluginHosts(signal?: AbortSignal): Promise<void> {
  const loaded = await useHosts.getState().load();
  if (!loaded || signal?.aborted) return;
  const current = useHosts.getState().hosts;
  for (const host of current) {
    if (
      useSsh
        .getState()
        .sessions.some((session) => session.hostId === host.id && session.title !== host.name)
    )
      useSsh.getState().renameHost(host.id, host.name);
  }
  for (const tab of useWorkspace.getState().tabs) {
    if (tab.kind !== "host" || !tab.hostId) continue;
    const host = current.find((item) => item.id === tab.hostId);
    if (host) useWorkspace.getState().renameHost(host.id, host.name);
    else useWorkspace.getState().removeHost(tab.hostId);
  }
}

/** Reconcile domain invalidations missed while the bridge was unavailable. */
export async function reconcilePluginWorkspace(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await Promise.all([
    refreshPluginHosts(signal),
    useSsh.getState().refresh(),
    reconcileStorageMetadata(signal),
  ]);
  if (signal.aborted) return;
  domainEvents.historyChanged();
  domainEvents.forwardsChanged();
  domainEvents.filesChanged({ source: { kind: "local" }, origin: "event-recovery" });
  for (const session of useSsh.getState().sessions)
    domainEvents.filesChanged({
      source: { kind: "remote", sessionId: session.id },
      origin: "event-recovery",
    });
}

export async function wirePluginWorkspaceBridge(signal?: AbortSignal): Promise<UnlistenFn> {
  if (signal?.aborted) return () => {};
  const pendingRequests = new Map<string, AbortController>();
  let disposed = false;
  const group = createSubscriptionGroup([
    (lifetime) =>
      nativeEvents.on(
        "plugin://workspace-request",
        (payload) => {
          if (disposed || pendingRequests.has(payload.requestId)) return;
          const controller = new AbortController();
          pendingRequests.set(payload.requestId, controller);
          void (async () => {
            try {
              const result = await runPluginWorkspaceRequest(payload, controller.signal);
              await invoke("plugin_workspace_reply", {
                requestId: payload.requestId,
                result,
                error: null,
              });
            } catch (error) {
              const message = isIpcError(error)
                ? error.message
                : error instanceof Error
                  ? error.message
                  : "requestFailed";
              await invoke("plugin_workspace_reply", {
                requestId: payload.requestId,
                result: null,
                error: message,
              }).catch(() => {});
            } finally {
              pendingRequests.delete(payload.requestId);
            }
          })();
        },
        lifetime,
      ),
    (lifetime) =>
      nativeEvents.on(
        "plugin://workspace-cancelled",
        (payload) => {
          pendingRequests.get(payload.requestId)?.abort();
          pendingConfirmations.get(payload.requestId)?.();
        },
        lifetime,
      ),
    (lifetime) =>
      nativeEvents.on(
        "plugin://domain-changed",
        (payload) => {
          if (payload.domain === "hosts") void refreshPluginHosts(lifetime);
          if (payload.domain === "forwardingHosts")
            void import("@/features/forwarding/data/hosts").then(({ useForwardingHosts }) => {
              const store = useForwardingHosts.getState();
              // Keep the bridge passive until the forwarding surface has been
              // opened. Once it is loaded, reflect imports and edits from
              // satellite windows without requiring a restart.
              if (store.loaded || store.loading) void store.load();
            });
          if (payload.domain === "sessions") void useSsh.getState().refresh();
          if (payload.domain === "storage") return reconcileStorageMetadata(lifetime);
          if (payload.domain === "forwards") domainEvents.forwardsChanged();
          if (payload.domain === "history")
            domainEvents.historyChanged(payload.hostId ?? undefined);
          if (payload.domain === "files")
            domainEvents.filesChanged({
              source: payload.sessionId
                ? { kind: "remote", sessionId: payload.sessionId }
                : { kind: "local" },
              origin: "plugin-api",
            });
        },
        lifetime,
      ),
  ]);
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener("abort", cleanup);
    group.dispose();
    for (const controller of pendingRequests.values()) controller.abort();
    pendingRequests.clear();
    for (const cancel of pendingConfirmations.values()) cancel();
  };
  signal?.addEventListener("abort", cleanup, { once: true });
  try {
    await group.start();
  } catch (error) {
    cleanup();
    throw error;
  }
  return cleanup;
}
