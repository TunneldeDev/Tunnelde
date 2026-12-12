import { MainNativeEditorPage } from "@/features/editor/components/NativeEditorPage";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/ui/display/Misc";
import { HistoryPage } from "@/features/history/HistoryPage";
import { ProcessesPage } from "@/features/monitor/ProcessesPage";
import { MonitorPage } from "@/features/monitor/MonitorPage";
import { PluginViewPage } from "@/features/plugins/views/components/PluginViewPage";
import { PluginCommandPage } from "@/features/plugins/commands/components/PluginCommandPage";
import { PluginDetailPage } from "@/features/plugins/components/PluginDetailPage";
import { MainNativeHostPage } from "@/features/hosts/detail/NativeHostPage";
import { MainNativeFilePage } from "@/features/sftp/components/NativeFilePage";
import { RestoredFilePane } from "@/features/sftp/components/RestoredFilePane";
import { MainNativeSettingsPage } from "@/features/settings/window/NativeSettingsPage";
import { KnownHostsPage } from "@/features/settings/knownHosts/KnownHostsPage";
import { MainNativeTerminalPage } from "@/features/terminal/components/NativeTerminalPage";
import { useNavigation } from "@/store/workspace/navigation";
import { WelcomePage } from "@/features/welcome/WelcomePage";
import { useWorkspace, type WorkspaceTab } from "@/store/workspace";
import { SidebarMount } from "@/components/layout/sidebar/SidebarDock";
import { sidebarViewOf } from "@/lib/session/workspace/sidebarDock";

function TabBody({
  tab,
  active,
  visible,
}: {
  tab: WorkspaceTab;
  active: boolean;
  visible: boolean;
}) {
  switch (tab.kind) {
    case "sidebar": {
      const view = sidebarViewOf(tab.id);
      return view ? <SidebarMount view={view} docked /> : null;
    }
    case "welcome":
      return <WelcomePage />;
    case "host":
      return <MainNativeHostPage tabId={tab.id} hostId={tab.hostId} />;
    case "settings":
      return <MainNativeSettingsPage tabId={tab.id} visible={visible} />;
    case "knownHosts":
      return <KnownHostsPage />;
    case "about":
      return <LegacyUpdates tabId={tab.id} visible={visible} section="about" />;
    case "updates":
      return <LegacyUpdates tabId={tab.id} visible={visible} />;
    case "terminal":
      return <MainNativeTerminalPage sessionId={tab.id.replace("terminal:", "")} active={active} />;
    case "sftp":
      if (
        tab.filePane?.source.kind === "remote" &&
        tab.filePane.offline &&
        tab.filePane.remoteIdentity
      )
        return <RestoredFilePane tab={tab} />;
      return (
        <MainNativeFilePage
          key={tab.filePane ? `${tab.id}:single` : `${tab.id}:dual`}
          sessionId={
            tab.filePane?.ownerSessionId ?? tab.id.replace("sftp:", "").split(":copy:")[0]!
          }
          single={tab.filePane}
          scopeId={tab.filePane || tab.id.includes(":copy:") ? tab.id : undefined}
          tabId={tab.id}
        />
      );
    case "editor":
      return <MainNativeEditorPage tabId={tab.id} active={active} />;
    case "history":
      return <HistoryPage sessionId={tab.id.replace("history:", "")} />;
    case "processes":
      return <ProcessesPage sessionId={tab.id.replace("processes:", "")} active={visible} />;
    case "monitor":
      return <MonitorPage sessionId={tab.id.replace("monitor:", "")} active={visible} />;
    case "pluginView": {
      const rest = tab.id.replace("plugin:", "");
      const separator = rest.indexOf(":");
      const pluginId = separator >= 0 ? rest.slice(0, separator) : rest;
      const viewId = separator >= 0 ? rest.slice(separator + 1) : "default";
      if (viewId === "$command") return <PluginCommandPage pluginId={pluginId} />;
      return <PluginViewPage pluginId={pluginId} viewId={viewId} visible={visible} />;
    }
    case "pluginDetail": {
      const [, sourceId, pluginId] = tab.id.split(":");
      return <PluginDetailPage sourceId={sourceId ?? "local"} pluginId={pluginId ?? ""} />;
    }
    default:
      return null;
  }
}

function LegacyUpdates({
  visible,
  tabId,
  section = "updates",
}: {
  visible: boolean;
  tabId: string;
  section?: "updates" | "about";
}) {
  useLayoutEffect(() => {
    useNavigation.getState().selectSettings(section);
  }, [section]);
  return <MainNativeSettingsPage tabId={tabId} visible={visible} />;
}

export function TabContent({ paneId }: { paneId?: string }) {
  const { t } = useTranslation();
  const tabs = useWorkspace((state) => state.tabs);
  const panes = useWorkspace((state) => state.panes);
  const activePaneId = useWorkspace((state) => state.activePaneId);
  const pane = panes.find((item) => item.id === (paneId ?? activePaneId));
  const mount = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const target = mount.current;
    if (!target || !pane) return;
    for (const id of pane.tabIds) {
      const container = tabContainer(id);
      if (container.parentElement !== target) target.appendChild(container);
      container.hidden = id !== pane.activeId || !!tabs.find((tab) => tab.id === id)?.hidden;
    }
  }, [pane, tabs]);

  useEffect(() => {
    const target = mount.current;
    if (!target || !pane) return;
    // Portal events follow their React owner. Listen on the actual DOM mount so
    // clicking or tabbing into a page still focuses the group containing it.
    const focus = () => {
      if (useWorkspace.getState().activePaneId !== pane.id)
        useWorkspace.getState().activatePane(pane.id);
    };
    // Promote after the portal's React handler. Updating controlled inputs from
    // native capture can reset their DOM value before React reads the edit.
    const keep = (event: Event) => {
      if (
        event.type === "click" &&
        (!(event.target instanceof Element) ||
          !event.target.closest(
            "button,input,select,textarea,[role=button],[role=switch],[role=checkbox]",
          ))
      )
        return;
      const id = (event.target as Element | null)?.closest<HTMLElement>("[data-content-tab-id]")
        ?.dataset.contentTabId;
      if (id) useWorkspace.getState().keepTab(id);
    };
    target.addEventListener("mousedown", focus);
    target.addEventListener("focusin", focus);
    target.addEventListener("input", keep);
    target.addEventListener("change", keep);
    target.addEventListener("click", keep);
    return () => {
      target.removeEventListener("mousedown", focus);
      target.removeEventListener("focusin", focus);
      target.removeEventListener("input", keep);
      target.removeEventListener("change", keep);
      target.removeEventListener("click", keep);
    };
  }, [pane]);

  if (!pane || pane.tabIds.length === 0) {
    return (
      <div className="page">
        <EmptyState title={t("host.emptyTitle")} body={t("host.emptyBody")} />
      </div>
    );
  }

  return (
    <div
      ref={mount}
      className="pane-content"
      style={{ display: "flex", flex: "1 1 0", minWidth: 0, minHeight: 0 }}
    />
  );
}

const tabContainers = new Map<string, HTMLDivElement>();

function tabContainer(id: string): HTMLDivElement {
  let container = tabContainers.get(id);
  if (!container) {
    container = document.createElement("div");
    container.className = "tab-panel";
    container.dataset.contentTabId = id;
    container.hidden = true;
    tabContainers.set(id, container);
  }
  return container;
}

/** Own each page once; moving its DOM between groups keeps live terminals and file views intact. */
export function WorkspaceContents() {
  const tabs = useWorkspace((state) => state.tabs);
  const panes = useWorkspace((state) => state.panes);
  const activePaneId = useWorkspace((state) => state.activePaneId);

  useEffect(() => {
    const ids = new Set(tabs.map((tab) => tab.id));
    for (const [id, container] of tabContainers) {
      if (ids.has(id)) continue;
      container.remove();
      tabContainers.delete(id);
    }
  }, [tabs]);

  return tabs.map((tab) => {
    const owner = panes.find((pane) => pane.tabIds.includes(tab.id));
    const visible = owner?.activeId === tab.id && !tab.hidden;
    return createPortal(
      <TabBody tab={tab} visible={visible} active={visible && owner?.id === activePaneId} />,
      tabContainer(tab.id),
      tab.id,
    );
  });
}
