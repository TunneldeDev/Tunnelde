import { create } from "zustand";
import { panelPresentation } from "./panelPresentation";
import { useWorkspace } from "@/store/workspace";
import { sidebarTabId, SIDEBAR_VIEWS } from "@/lib/session/workspace/sidebarDock";
import type { PluginSidebarView } from "@/lib/plugins/workspace/sidebars";

export type SettingsSection =
  | "network"
  | "security"
  | "general"
  | "appearance"
  | "workspace"
  | "terminal"
  | "shortcuts"
  | "files"
  | "editor"
  | "monitor"
  | "plugins"
  | "updates"
  | "about"
  | "advanced"
  | "habits";
export type BuiltinSidebarView =
  | "serverOverview"
  | "hosts"
  | "knownHosts"
  | "plugins"
  | "forwarding"
  | "tasks"
  | "output"
  | "filePreview"
  | "connections";
export type SidebarView = BuiltinSidebarView | PluginSidebarView;

interface SidebarLocation {
  activeSidebar: SidebarView;
  sidebarVisible: boolean;
}

interface SidebarState extends SidebarLocation {
  sidebarPreview?: { view: SidebarView; previous: SidebarLocation };
}

/** A preview borrows the sidebar without changing the user's saved selection. */
export function savedSidebar(state: SidebarState): SidebarLocation {
  const preview = state.sidebarPreview;
  return preview && state.sidebarVisible && state.activeSidebar === preview.view
    ? preview.previous
    : state;
}

interface NavigationState extends SidebarState {
  visitedSidebars: SidebarView[];
  settingsSection: SettingsSection;
  settingsRequest: number;
  forwardingTarget: { hostId: string; sessionId: string; revision: number } | null;
  toggleSidebar: () => void;
  selectSidebar: (view: SidebarView) => void;
  showSidebar: (view: SidebarView) => void;
  showOutput: () => void;
  showForwarding: (hostId: string, sessionId: string) => void;
  rememberSidebar: (view: SidebarView) => void;
  selectSettings: (section: SettingsSection) => void;
}

export const useNavigation = create<NavigationState>((set) => ({
  sidebarVisible: true,
  activeSidebar: "hosts",
  visitedSidebars: ["hosts"],
  settingsSection: "general",
  settingsRequest: 0,
  forwardingTarget: null,
  toggleSidebar: () =>
    set((state) => {
      const tabs = useWorkspace.getState().tabs;
      const docked = tabs.some((tab) => tab.id === sidebarTabId(state.activeSidebar));
      if (docked) {
        const available = SIDEBAR_VIEWS.find(
          (view) => !tabs.some((tab) => tab.id === sidebarTabId(view)),
        );
        return available
          ? {
              activeSidebar: available,
              sidebarVisible: true,
              visitedSidebars: state.visitedSidebars.includes(available)
                ? state.visitedSidebars
                : [...state.visitedSidebars, available],
            }
          : state;
      }
      return { sidebarVisible: !state.sidebarVisible };
    }),
  rememberSidebar: (view) =>
    set((state) =>
      state.visitedSidebars.includes(view)
        ? state
        : { visitedSidebars: [...state.visitedSidebars, view] },
    ),
  selectSidebar: (activeSidebar) => {
    if (panelPresentation(activeSidebar).getState().open) {
      panelPresentation(activeSidebar).getState().raise();
      return;
    }
    const workspace = useWorkspace.getState();
    if (workspace.tabs.some((tab) => tab.id === sidebarTabId(activeSidebar))) {
      workspace.activate(sidebarTabId(activeSidebar));
      return;
    }
    const preferred = panelPresentation(activeSidebar).getState().preferred;
    if (preferred === "floating") {
      set((state) => ({
        sidebarVisible: state.activeSidebar === activeSidebar ? false : state.sidebarVisible,
      }));
      useNavigation.getState().rememberSidebar(activeSidebar);
      panelPresentation(activeSidebar).getState().show();
      return;
    }
    if (preferred === "workspace") {
      workspace.openSidebar(activeSidebar);
      return;
    }
    set((state) => ({
      activeSidebar,
      sidebarVisible: state.activeSidebar === activeSidebar ? !state.sidebarVisible : true,
      visitedSidebars: state.visitedSidebars.includes(activeSidebar)
        ? state.visitedSidebars
        : [...state.visitedSidebars, activeSidebar],
    }));
  },
  showSidebar: (activeSidebar) => {
    if (panelPresentation(activeSidebar).getState().open) {
      panelPresentation(activeSidebar).getState().raise();
      return;
    }
    const workspace = useWorkspace.getState();
    if (workspace.tabs.some((tab) => tab.id === sidebarTabId(activeSidebar))) {
      workspace.activate(sidebarTabId(activeSidebar));
      return;
    }
    const preferred = panelPresentation(activeSidebar).getState().preferred;
    if (preferred === "floating") {
      set((state) => ({
        sidebarVisible: state.activeSidebar === activeSidebar ? false : state.sidebarVisible,
      }));
      useNavigation.getState().rememberSidebar(activeSidebar);
      panelPresentation(activeSidebar).getState().show();
      return;
    }
    if (preferred === "workspace") {
      workspace.openSidebar(activeSidebar);
      return;
    }
    set((state) => ({
      activeSidebar,
      sidebarVisible: true,
      visitedSidebars: state.visitedSidebars.includes(activeSidebar)
        ? state.visitedSidebars
        : [...state.visitedSidebars, activeSidebar],
    }));
  },
  showForwarding: (hostId, sessionId) => {
    set((state) => ({
      forwardingTarget: {
        hostId,
        sessionId,
        revision: (state.forwardingTarget?.revision ?? 0) + 1,
      },
    }));
    useNavigation.getState().showSidebar("forwarding");
  },
  showOutput: () => {
    const navigation = useNavigation.getState();
    const workspace = useWorkspace.getState();
    const id = sidebarTabId("output");
    if (workspace.tabs.some((tab) => tab.id === id)) {
      navigation.showSidebar("output");
      return;
    }
    const presentation = panelPresentation("output").getState();
    if (
      presentation.open ||
      presentation.preferred === "floating" ||
      presentation.preferred === "sidebar"
    ) {
      navigation.showSidebar("output");
      return;
    }
    workspace.ensureWelcome();
    workspace.splitTab(id, "column", "after", "root");
    const layout = useWorkspace.getState().layout;
    if (layout.kind === "split") useWorkspace.getState().resizeSplit(layout.id, 0.68);
  },
  selectSettings: (settingsSection) =>
    set((state) => ({ settingsSection, settingsRequest: state.settingsRequest + 1 })),
}));
