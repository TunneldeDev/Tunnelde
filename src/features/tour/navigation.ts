import { sidebarTabId } from "@/lib/session/workspace/sidebarDock";
import { useWorkspace } from "@/store/workspace";
import { openHostDraft } from "@/store/workspace/hostEditor";
import { useNavigation } from "@/store/workspace/navigation";
import { panelPresentation } from "@/store/workspace/panelPresentation";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { temporaryVisit } from "@/store/workspace/persistence";
import type { TourSidebar, TourStep } from "./catalog";

interface Visit {
  key: string;
  tabId?: string;
  existing?: boolean;
  end?: (keep: boolean) => void;
  restore(): void;
}

function ownedElsewhere(panelId: string) {
  const { snapshot, windowId } = usePanelWindows.getState();
  return (
    snapshot.panels.some((panel) => panel.panelId === panelId && panel.windowId !== windowId) ||
    snapshot.transfers.some(({ offer }) => offer.lease.panelId === panelId)
  );
}

function showSidebar(sidebar: TourSidebar): Visit | undefined {
  const { open, preferred } = panelPresentation(sidebar).getState();
  const previous = useNavigation.getState();
  // Leave independent windows, docked tabs and floating geometry with their owner.
  if (
    open ||
    (previous.sidebarVisible &&
      (previous.activeSidebar === sidebar || previous.activeSidebar === "filePreview")) ||
    (preferred && preferred !== "sidebar") ||
    ownedElsewhere(sidebar) ||
    useWorkspace.getState().tabs.some((tab) => tab.id === sidebarTabId(sidebar))
  )
    return;
  const preview = {
    view: sidebar,
    previous: { activeSidebar: previous.activeSidebar, sidebarVisible: previous.sidebarVisible },
  };
  useNavigation.setState({ sidebarPreview: preview });
  previous.showSidebar(sidebar);
  return {
    key: sidebar,
    end(keep) {
      if (keep && useNavigation.getState().sidebarPreview === preview)
        useNavigation.setState({ sidebarPreview: undefined });
    },
    restore() {
      const current = useNavigation.getState();
      if (current.sidebarPreview !== preview) return;
      if (current.activeSidebar !== sidebar || !current.sidebarVisible) {
        useNavigation.setState({ sidebarPreview: undefined });
        return;
      }
      useNavigation.setState({
        sidebarPreview: undefined,
        ...preview.previous,
        visitedSidebars: previous.visitedSidebars.includes(sidebar)
          ? current.visitedSidebars
          : current.visitedSidebars.filter((view) => view !== sidebar),
      });
    },
  };
}

function revealTab(tabId: string, key: string): Visit | undefined {
  const before = useWorkspace.getState();
  const owner = before.panes.find((pane) => pane.tabIds.includes(tabId));
  if (!owner || (owner.floating && owner.activeId !== tabId)) return;
  if (owner.activeId !== tabId) before.activate(tabId);
  return {
    end: temporaryVisit(tabId, before),
    key,
    tabId,
    existing: true,
    restore() {
      const state = useWorkspace.getState();
      if (owner.activeId === tabId || state.activeId !== tabId) return;
      for (const id of new Set([owner.activeId, before.activeId])) {
        if (id && state.tabs.some((tab) => tab.id === id && !tab.hidden)) state.activate(id);
      }
    },
  };
}

// Never activate a saved but unmounted session, or guess between unrelated hosts.
function mountedTab(step: TourStep) {
  if (!step.tab) return;
  const { tabs, activeId } = useWorkspace.getState();
  const ids = new Set(
    tabs.filter((tab) => !tab.hidden && tab.kind === step.tab).map((tab) => tab.id),
  );
  if (!ids.size) return;
  const elements = Array.from(document.querySelectorAll<HTMLElement>("[data-content-tab-id]"));
  const matching = elements.filter((node) => {
    if (!ids.has(node.dataset.contentTabId ?? "") || node.closest("[inert]")) return false;
    return (
      node.querySelector(step.target) ||
      (step.id === "runRules" && node.querySelector('[data-tour="add-forward"], .forward-editor'))
    );
  });
  const selected =
    matching.find((node) => node.dataset.contentTabId === activeId) ??
    (matching.length === 1 ? matching[0] : undefined);
  return selected?.dataset.contentTabId;
}

function openPage(
  destination: Exclude<NonNullable<TourStep["destination"]>, { sidebar: TourSidebar }>,
): Visit | undefined {
  const before = useWorkspace.getState();
  const previousSection = useNavigation.getState().settingsSection;
  const settings = "settings" in destination;
  if (settings) {
    // Changing categories can discard sensitive form state in an existing Settings view.
    // Show its navigation entry instead. Never evict a replaceable preview to run a tour.
    const existing = before.tabs.find((tab) => ["settings", "updates", "about"].includes(tab.kind));
    if (existing) {
      const detached = usePanelWindows
        .getState()
        .snapshot.settingsPages?.some(({ panelId }) => ownedElsewhere(panelId));
      return existing.hidden || detached ? undefined : revealTab(existing.id, "settings");
    }
    useNavigation.getState().selectSettings(destination.settings);
    before.openPage("settings", { preview: false });
  }
  const tabId = settings ? "page:settings" : openHostDraft(destination.protocol);
  const created = useWorkspace.getState().tabs.find((tab) => tab.id === tabId);
  const owner = useWorkspace.getState().panes.find((pane) => pane.tabIds.includes(tabId));
  const replaced = before.panes.find((pane) => pane.id === owner?.id)?.activeId;
  return {
    key: settings ? "settings" : destination.protocol,
    end: temporaryVisit(tabId, before),
    tabId,
    restore() {
      const current = useWorkspace.getState();
      const tab = current.tabs.find((tab) => tab.id === tabId);
      // Only retire the exact, untouched tab we created. A dirty or replaced tab is user work.
      if (!tab || tab !== created || tab.pinned || tab.hostEdit?.dirty || tab.hostEdit?.saving)
        return;
      const active = current.activeId === tabId;
      current.close(tabId);
      if (settings) useNavigation.getState().selectSettings(previousSection);
      if (!active) return;
      const restoreTab = (id: string | null | undefined) => {
        const state = useWorkspace.getState();
        if (id && state.tabs.some((item) => item.id === id && !item.hidden)) state.activate(id);
      };
      restoreTab(replaced);
      if (before.activeId !== replaced) restoreTab(before.activeId);
    },
  };
}

/** Only navigation is automatic. No synthetic clicks, connections or confirmation actions. */
export function createTourNavigation() {
  let visit: Visit | undefined;
  const origin = useWorkspace.getState().activeId;
  function restore() {
    visit?.end?.(false);
    visit?.restore();
    visit = undefined;
  }
  function keep() {
    visit?.end?.(true);
    visit = undefined;
  }
  return {
    show(step: TourStep) {
      const { destination } = step;
      const retained = mountedTab(step);
      if (retained) {
        if (visit?.key !== retained) {
          restore();
          visit = revealTab(retained, retained);
        }
        if (visit) return retained;
      }
      if (!destination) {
        restore();
        return;
      }
      if ("sidebar" in destination) {
        if (visit?.key !== destination.sidebar) {
          restore();
          visit = showSidebar(destination.sidebar);
        }
        return;
      }
      const key = "settings" in destination ? "settings" : destination.protocol;
      if (visit?.key !== key) {
        restore();
        visit = openPage(destination);
      } else if (
        "settings" in destination &&
        !visit.existing &&
        visit.tabId === useWorkspace.getState().activeId &&
        destination.settings !== useNavigation.getState().settingsSection
      ) {
        useNavigation.getState().selectSettings(destination.settings);
      }
      return visit?.tabId;
    },
    // Settings inputs can contain unsaved local state that the tab does not track.
    // Once edited, treat this like an existing page on all subsequent visits.
    edited() {
      if (visit?.key === "settings" && !visit.existing) keep();
    },
    returnToPage() {
      restore();
      const state = useWorkspace.getState();
      if (
        origin &&
        state.activeId !== origin &&
        state.tabs.some((tab) => tab.id === origin && !tab.hidden)
      )
        state.activate(origin);
    },
    keep,
    restore,
  };
}
