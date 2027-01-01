import {
  hostDetailIds,
  hostDetailTabId,
  bindHostDetail,
  synchronizeHostDetails,
} from "@/features/hosts/detail/registration";
import {
  settingsWindowIds,
  settingsWindowTabId,
  bindSettingsWindow,
  synchronizeSettingsWindows,
} from "@/features/settings/window/registration";
import { useHosts } from "@/store/hosts/hosts";
import {
  editorWindowIds,
  editorWindowTabId,
  bindEditorWindow,
} from "@/features/editor/runtime/editorWindowRegistration";
import {
  bindFileWindow,
  fileWindowTabs,
  synchronizeFileWindows,
} from "@/features/sftp/runtime/fileWindowRegistration";
import { useWorkspace } from "@/store/workspace";
import { useSsh } from "@/store/session/ssh";
import { useSettings } from "@/store/preferences/settings";
import { frontendRuntime } from "@/lib/extensions/frontendRuntime";
import { synchronizePluginAdapters } from "@/lib/panels/presentation/pluginAdapters";
import { startNativePluginUi } from "@/lib/panels/native/windowPluginUi";
import { startPresentationRequests } from "@/lib/panels/presentation/presentationRequests";
import { installPanelWindowDrag } from "@/lib/panels/native/windowDrag";
import { notifyError } from "@/lib/api/errors";
import { initializePanelWindow, type PanelWindowClient } from "@/lib/panels/native/windowClient";
import { startPanelWindowCoordinator } from "@/lib/panels/native/windowCoordinator";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { usePlugins } from "@/store/plugins";
import { useFilePreview } from "@/store/files/filePreview";
import { SIDEBAR_VIEWS } from "@/lib/session/workspace/sidebarDock";
import { pluginSidebars } from "@/lib/plugins/workspace/sidebars";
import { reportError } from "@/lib/diagnostics";

import { createWindowViews, installWindowViews } from "@/lib/panels/native/windowViews";
import {
  createMainPanelPresentation,
  revealReturnedWorkspaceTabs,
  retainReturnableWorkspaceTabs,
} from "@/lib/panels/presentation/mainPresentation";
import {
  installSourcePanelPresentation,
  startSourcePanelFocus,
} from "@/lib/panels/presentation/sourcePresentation";
import { startPanelMoveRequests } from "@/lib/panels/native/windowMoveRequests";
import { startPanelActions } from "./panelActions";
import { installDeclarativeViewOwnerRegistry } from "@/lib/plugins/views/ownerRegistry";
import { startPanelReadModels } from "./panelReadModels";
import { startNativeMonitoring } from "@/features/monitor/runtime/native";

let client: PanelWindowClient | null = null;
export const mainPanelWindowClient = () => client;
export async function startPanelWindows(signal: AbortSignal) {
  const current = await initializePanelWindow();
  if (signal.aborted) {
    current.dispose();
    return () => {};
  }
  if (current.windowId !== "main") {
    current.dispose();
    throw new Error("panel.window.coordinatorRequired");
  }
  client = current;
  const views = createWindowViews(current);
  const uninstallViews = installWindowViews(views);
  const failure = (error: unknown) => reportError("panels.windows", "coordinator", error);
  const declarativeClient = current.declarativeViews(failure);
  const uninstallDeclarativeOwners = installDeclarativeViewOwnerRegistry();
  const coordinator = startPanelWindowCoordinator(current, {
    panelIds: () => [
      ...SIDEBAR_VIEWS.filter(
        (view) => view !== "filePreview" || useFilePreview.getState().file !== null,
      ),
      ...pluginSidebars(usePlugins.getState().items).map((item) => item.view),
      ...fileWindowTabs().map((tab) => tab.id),
      ...editorWindowIds(),
      ...hostDetailIds(),
      ...settingsWindowIds(),
      ...useWorkspace
        .getState()
        .tabs.filter((tab) => tab.kind === "rdp" && tab.rdp)
        .map((tab) => tab.id),
      ...useWorkspace
        .getState()
        .tabs.filter(
          (tab) =>
            tab.kind === "terminal" &&
            (useSsh.getState().sessions.some((session) => tab.id === `terminal:${session.id}`) ||
              usePanelWindows
                .getState()
                .snapshot.terminalViews?.some((view) => view.panelId === tab.id)),
        )
        .map((tab) => tab.id),
    ],
    registerPanel: (id) =>
      id.startsWith("rdp:")
        ? current.rdp.bind(
            id.slice(4),
            (() => {
              const target = useWorkspace.getState().tabs.find((tab) => tab.id === id)?.rdp;
              return target?.hostId
                ? {
                    ...target,
                    hostId: target.hostId,
                    username: target.username ?? "",
                    protocol: "rdp" as const,
                  }
                : undefined;
            })(),
          )
        : settingsWindowTabId(id)
          ? bindSettingsWindow(current, id)
          : hostDetailTabId(id)
            ? bindHostDetail(current, id)
            : editorWindowTabId(id)
              ? bindEditorWindow(current, id)
              : id.startsWith("terminal:")
                ? current.terminals.bind(id.slice("terminal:".length))
                : fileWindowTabs().some((tab) => tab.id === id)
                  ? bindFileWindow(current, id)
                  : current.control({ action: "addPanel", panelId: id }),
    synchronize: async (snapshot) => {
      revealReturnedWorkspaceTabs(snapshot);
      await synchronizeFileWindows(current);
      await synchronizeHostDetails(current, snapshot);
      await synchronizeSettingsWindows(current, snapshot);
      const allow = !useSettings.getState().settings.uiProviders.terminal;
      for (const view of snapshot.terminalViews ?? [])
        if (view.allowMove !== allow) await current.terminals.configure(view.panelId, allow);
      const declarative = pluginSidebars(usePlugins.getState().items).flatMap((item) => {
        const plugin = usePlugins.getState().items.find((entry) => entry.id === item.pluginId);
        return item.kind === "blocks"
          ? [
              {
                panelId: item.view,
                pluginId: item.pluginId,
                runtimeId: plugin?.runtimeId ?? "",
                viewId: item.id,
              },
            ]
          : [];
      });
      await synchronizePluginAdapters(
        current.pluginViews(failure),
        snapshot,
        pluginSidebars(usePlugins.getState().items).flatMap((item) => {
          const factory = frontendRuntime.factoryOwner(item.pluginId, item.id);
          const legacy = factory ? undefined : frontendRuntime.legacyOwner(item.pluginId, item.id);
          const owner = factory ?? legacy;
          return owner
            ? [
                {
                  panelId: item.view,
                  viewId: item.id,
                  owner,
                  legacyActivation: !factory,
                },
              ]
            : [];
        }),
        declarative.filter((item) => !!item.runtimeId),
        declarativeClient,
      );
    },
    receive: (snapshot) => {
      usePanelWindows.setState({ windowId: current.windowId, available: true, snapshot });
      void views.reconcile(snapshot).catch(failure);
    },
    stage: views.stage,
    failure,
  });
  const stop = [
    startNativeMonitoring(current.monitor),
    startNativePluginUi(current, failure),
    installSourcePanelPresentation(createMainPanelPresentation()),
    startPanelMoveRequests(current, failure),
    startPresentationRequests(current, failure),
    startSourcePanelFocus(current, failure),
    installPanelWindowDrag(current, (error) =>
      notifyError(error, { domain: "panels.windows", operation: "drag" }),
    ),
    usePlugins.subscribe(coordinator.refresh),
    frontendRuntime.subscribe(coordinator.refresh),
    useFilePreview.subscribe(coordinator.refresh),
    useWorkspace.subscribe((state) => {
      retainReturnableWorkspaceTabs(state.tabs);
      coordinator.refresh();
    }),
    useHosts.subscribe(coordinator.refresh),
    useSsh.subscribe(coordinator.refresh),
    useSettings.subscribe(coordinator.refresh),
  ];
  let stopModels = () => {};
  let stopActions = () => {};
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    for (const release of stop) release();
    coordinator.dispose();
    stopModels();
    stopActions();
    uninstallDeclarativeOwners();
    uninstallViews();
    current.dispose();
    if (client === current) {
      client = null;
      usePanelWindows.setState({ available: false });
    }
  };
  signal.addEventListener("abort", dispose, { once: true });
  await coordinator.ready;
  // Registration is asynchronous; publish only after its initial reconciliation.
  if (!disposed) {
    const snapshot = await current.snapshot();
    if (snapshot.panels.some((p) => p.panelId === "connections")) {
      stopActions = startPanelActions(current, failure);
      stopModels = startPanelReadModels(current, failure);
    }
  }
  return dispose;
}
