import { usePanelWindows } from "@/store/workspace/panelWindows";
import { windowViews } from "../native/windowViews";
import { reportError } from "@/lib/diagnostics";

import { canFloatPluginView } from "@/lib/plugins/workspace/presentation";
import { preservePanelFocus } from "../state/focus";
import { useNavigation, type SidebarView } from "@/store/workspace/navigation";
import { useWorkspace } from "@/store/workspace";
import { panelPresentation } from "@/store/workspace/panelPresentation";
import { sidebarTabId } from "@/lib/session/workspace/sidebarDock";

import type { PanelPresentation } from "@/store/workspace/panelPresentation";
export type { PanelPresentation } from "@/store/workspace/panelPresentation";

export function panelLocation(view: SidebarView): PanelPresentation {
  if (useWorkspace.getState().tabs.some((tab) => tab.id === sidebarTabId(view))) return "workspace";
  if (!canFloatPluginView(view)) return "sidebar";
  const state = panelPresentation(view).getState();
  return state.open || state.preferred === "floating" ? "floating" : "sidebar";
}

export function setPanelLocation(view: SidebarView, location: PanelPresentation) {
  if (location === "floating" && !canFloatPluginView(view))
    throw new Error("panel.presentationUnsupported");
  const floating = panelPresentation(view).getState();
  preservePanelFocus(view);
  if (location === "floating") {
    const workspace = useWorkspace.getState();
    const id = sidebarTabId(view);
    if (workspace.tabs.some((tab) => tab.id === id)) workspace.returnSidebar(view);
    if (useNavigation.getState().activeSidebar === view)
      useNavigation.setState({ sidebarVisible: false });
    useNavigation.getState().rememberSidebar(view);
    floating.setPreferred("floating");
    floating.show();
  } else {
    floating.close();
    floating.setPreferred(location);
    if (location === "workspace") useWorkspace.getState().openSidebar(view);
    else useWorkspace.getState().returnSidebar(view);
  }
}

/** A close hides presentation, never stops the resources displayed by the panel. */
export function closePanel(view: SidebarView) {
  panelPresentation(view).getState().close();
  const workspace = useWorkspace.getState();
  if (workspace.tabs.some((tab) => tab.id === sidebarTabId(view))) {
    workspace.close(sidebarTabId(view));
  } else if (useNavigation.getState().activeSidebar === view) {
    useNavigation.setState({ sidebarVisible: false });
  }
}

function focusRemotePanel(view: SidebarView) {
  const { available, snapshot, windowId } = usePanelWindows.getState();
  const owner = snapshot.panels.find((panel) => panel.panelId === view);
  if (!available || !owner || owner.windowId === windowId) return false;
  const client = windowViews()?.client;
  if (!client) return false;
  void client.focus(view).catch((error) => reportError("panels.windows", "focus", error));
  return true;
}

export function revealPanel(view: SidebarView, fallback: PanelPresentation = "sidebar") {
  if (focusRemotePanel(view)) return;
  const workspace = useWorkspace.getState();
  if (workspace.tabs.some((tab) => tab.id === sidebarTabId(view))) {
    workspace.activate(sidebarTabId(view));
  } else if (panelPresentation(view).getState().open) {
    panelPresentation(view).getState().raise();
  } else if (
    useNavigation.getState().sidebarVisible &&
    useNavigation.getState().activeSidebar === view
  ) {
    // Already visible. Leave the current location alone.
  } else {
    const preferred = panelPresentation(view).getState().preferred ?? fallback;
    setPanelLocation(
      view,
      preferred === "floating" && !canFloatPluginView(view) ? "sidebar" : preferred,
    );
  }
}

/** Status/navigation entry semantics shared by panels regardless of presentation. */
export function togglePanel(view: SidebarView, fallback: PanelPresentation = "sidebar") {
  if (focusRemotePanel(view)) return;
  const workspace = useWorkspace.getState();
  if (workspace.tabs.some((tab) => tab.id === sidebarTabId(view)))
    workspace.toggleDockedSidebar(view);
  else if (panelPresentation(view).getState().open) closePanel(view);
  else if (
    useNavigation.getState().sidebarVisible &&
    useNavigation.getState().activeSidebar === view
  )
    closePanel(view);
  else revealPanel(view, fallback);
}

/** Explicit entry points must not inherit a different presentation from history. */
export function togglePanelAt(view: SidebarView, location: "sidebar" | "floating") {
  if (focusRemotePanel(view)) return;
  const state = panelPresentation(view).getState();
  const navigation = useNavigation.getState();
  const inWorkspace = useWorkspace.getState().tabs.some((tab) => tab.id === sidebarTabId(view));
  const visibleHere =
    !inWorkspace &&
    (location === "floating"
      ? state.open
      : !state.open && navigation.sidebarVisible && navigation.activeSidebar === view);
  if (visibleHere) closePanel(view);
  else {
    // A status entry opens an anchored popover, including after a tray restore.
    // Saved coordinates from hidden/docked layouts must not displace it.
    if (location === "floating") state.setBounds(null);
    setPanelLocation(view, location);
  }
}
