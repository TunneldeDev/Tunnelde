import {
  Blocks,
  BookOpen,
  Bot,
  Folder,
  Keyboard,
  ListTodo,
  MessageCircle,
  MessageSquare,
  MoreHorizontal,
  Network,
  Plug,
  Server,
  Settings,
  Search,
  Palette,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";
import { useRef } from "react";
import {
  ACTIVITY_VIEWS,
  saveActivityVisibility,
  useHiddenActivityItems,
  type ActivityItem,
} from "@/lib/habits/activityBar";
import { togglePanelAt } from "@/lib/panels/presentation/controller";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/form/Button";
import { useNavigation } from "@/store/workspace/navigation";
import { useWorkspace } from "@/store/workspace";
import { useContextMenu } from "@/store/ui/contextMenu";
import { toast } from "@/store/ui/toasts";
import { sidebarMoveActions } from "./SidebarDockControls";
import {
  sidebarLabel,
  SIDEBAR_MIME,
  sidebarTabId,
  sidebarViewOf,
  TAB_MIME,
} from "@/lib/session/workspace/sidebarDock";
import { usePlugins } from "@/store/plugins";
import { pluginSidebars } from "@/lib/plugins/workspace/sidebars";
import type { SidebarView } from "@/store/workspace/navigation";
import { useQuickAccess } from "@/store/quickAccess";
import { usePanelPresentations, panelPresentation } from "@/store/workspace/panelPresentation";
import { Menu, type MenuAction } from "@/components/ui/overlay/Menu";
import { bindingsFor, displayShortcut } from "@/lib/keyboard/registry";
import { useSettings } from "@/store/preferences/settings";
import { useUpdates } from "@/store/updates";
import { openTour } from "@/features/tour/state";

const BUILTIN_ICONS = {
  hosts: Server,
  forwarding: Network,
  tasks: ListTodo,
  plugins: Blocks,
};

const PLUGIN_ICONS = {
  bot: Bot,
  "message-square": MessageSquare,
  "message-circle": MessageCircle,
  sparkles: Sparkles,
  blocks: Blocks,
  network: Network,
  terminal: Terminal,
  wrench: Wrench,
  plug: Plug,
  server: Server,
  folder: Folder,
  shield: Shield,
};

export function ActivityBar() {
  const { t } = useTranslation();
  const bar = useRef<HTMLElement>(null);
  const hidden = useHiddenActivityItems();
  const presentations = usePanelPresentations((state) => state.panels);
  const visible = useNavigation((state) => state.sidebarVisible);
  const activeSidebar = useNavigation((state) => state.activeSidebar);
  const select = useNavigation((state) => state.selectSidebar);
  const openPage = useWorkspace((state) => state.openPage);
  const kind = useWorkspace((state) => state.tabs.find((tab) => tab.id === state.activeId)?.kind);
  const tabs = useWorkspace((state) => state.tabs);
  const panes = useWorkspace((state) => state.panes);
  const plugins = usePlugins((state) => state.items);
  const keyboardShortcuts = useSettings((state) => state.settings.keyboardShortcuts);
  const views = [
    ...ACTIVITY_VIEWS.map((view) => ({
      view,
      Icon: BUILTIN_ICONS[view],
      label: sidebarLabel(view, t),
    })),
    ...pluginSidebars(plugins).map((view) => ({
      view: view.view,
      label: view.title,
      description: `${view.pluginId} · ${view.id}`,
      Icon:
        PLUGIN_ICONS[view.icon as keyof typeof PLUGIN_ICONS] ??
        (view.kind === "chat" ? Bot : Blocks),
    })),
  ];
  const shown = views.filter(({ view }) => !hidden.has(view));
  const showQuickAccess = !hidden.has("quickAccess");
  const showSettings = !hidden.has("settings");

  const openMenu = (target: EventTarget, x?: number, y?: number) => {
    const nav = bar.current;
    // The Settings popup is a portal and has its own keyboard navigation.
    if (!nav || !(target instanceof Element) || !nav.contains(target)) return;
    const trigger = target.closest("button") ?? nav;
    const rect = trigger.getBoundingClientRect();
    const panel = views.find(({ view }) => view === trigger.dataset.panelTrigger);
    const save = (item?: ActivityItem) => {
      try {
        saveActivityVisibility(item, item && hidden.has(item));
        // The invoking button can disappear, including the empty bar's recovery button.
        nav.focus({ preventScroll: true });
      } catch {
        toast(t("sidebar.saveIconsFailed"), "error");
      }
    };
    const icons: {
      view: ActivityItem;
      label: string;
      Icon: typeof Server;
      description?: string;
    }[] = [
      ...views,
      { view: "quickAccess", label: t("palette.title"), Icon: Search },
      { view: "settings", label: t("nav.settings"), Icon: Settings },
    ];
    const items: MenuAction[] = icons.map(({ view, label, Icon, description }) => ({
      label,
      description,
      icon: <Icon size={14} />,
      checkable: "checkbox",
      checked: !hidden.has(view),
      onSelect: () => save(view),
    }));
    items.push({
      label: t("sidebar.restoreIcons"),
      icon: <RotateCcw size={14} />,
      separatorBefore: true,
      disabled: hidden.size === 0,
      onSelect: () => save(),
    });
    if (panel) {
      const moves = sidebarMoveActions(panel.view, t);
      if (moves[0]) moves[0].separatorBefore = true;
      items.push(...moves);
    }
    useContextMenu
      .getState()
      .open(x ?? rect.right, y ?? rect.top, items, trigger, t("sidebar.manageIcons"));
  };
  const selectView = async (view: SidebarView) => {
    if (view === "tasks") {
      togglePanelAt(view, "sidebar");
      return;
    }
    if (panelPresentation(view).getState().open) {
      panelPresentation(view).getState().raise();
      return;
    }
    const current = useWorkspace.getState();
    const currentTab = current.tabs.find((tab) => tab.id === sidebarTabId(view));
    if (
      currentTab &&
      !currentTab.hidden &&
      current.panes.some((pane) => pane.activeId === currentTab.id)
    ) {
      current.toggleDockedSidebar(view);
      return;
    }
    const contribution = pluginSidebars(usePlugins.getState().items).find(
      (item) => item.view === view,
    );
    if (
      contribution &&
      usePlugins.getState().items.find((item) => item.id === contribution.pluginId)?.status !==
        "running"
    ) {
      await usePlugins.getState().start(contribution.pluginId);
      if (
        usePlugins.getState().items.find((item) => item.id === contribution.pluginId)?.status !==
        "running"
      )
        return;
    }
    const workspace = useWorkspace.getState();
    if (workspace.tabs.some((tab) => tab.id === sidebarTabId(view)))
      workspace.toggleDockedSidebar(view);
    else select(view);
  };
  const shortcutFor = (command: string) => {
    const binding = bindingsFor(command, keyboardShortcuts)[0];
    return binding ? displayShortcut(binding) : undefined;
  };
  const settingsMenuItems: MenuAction[] = [
    {
      label: t("quickMenu.commandPalette"),
      icon: <Palette size={14} />,
      shortcut: shortcutFor("palette.open"),
      onSelect: () => useQuickAccess.getState().show(">"),
    },
    {
      label: t("tour.title"),
      icon: <BookOpen size={14} />,
      shortcut: shortcutFor("tour.open"),
      onSelect: openTour,
    },
    {
      label: t("nav.settings"),
      icon: <Settings size={14} />,
      shortcut: shortcutFor("page.settings"),
      separatorBefore: true,
      onSelect: () => {
        useNavigation.getState().selectSettings("general");
        openPage("settings");
      },
    },
    {
      label: t("quickMenu.extensions"),
      icon: <Plug size={14} />,
      onSelect: () => {
        useNavigation.getState().selectSettings("plugins");
        openPage("settings");
      },
    },
    {
      label: t("shortcuts.title"),
      icon: <Keyboard size={14} />,
      shortcut: shortcutFor("keyboard.shortcuts"),
      onSelect: () => {
        useNavigation.getState().selectSettings("shortcuts");
        openPage("settings");
      },
    },
    {
      label: t("tasks.title"),
      icon: <ListTodo size={14} />,
      onSelect: () => void selectView("tasks"),
    },
    {
      label: t("quickMenu.themes"),
      icon: <Sparkles size={14} />,
      onSelect: () => {
        useNavigation.getState().selectSettings("appearance");
        openPage("settings");
      },
    },
    {
      label: t("updates.check"),
      icon: <RefreshCw size={14} />,
      separatorBefore: true,
      onSelect: () => {
        openPage("updates");
        void useUpdates.getState().check(true);
      },
    },
  ];
  return (
    <nav
      ref={bar}
      data-tour="activity"
      className="activitybar"
      aria-label={t("nav.workspace")}
      aria-keyshortcuts="Shift+F10 ContextMenu"
      tabIndex={-1}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        openMenu(event.target, event.clientX, event.clientY);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault();
        event.stopPropagation();
        openMenu(event.target);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(SIDEBAR_MIME)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        event.currentTarget.classList.add("is-return-target");
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          event.currentTarget.classList.remove("is-return-target");
      }}
      onDrop={(event) => {
        event.currentTarget.classList.remove("is-return-target");
        const view = sidebarViewOf(event.dataTransfer.getData(TAB_MIME));
        if (!view) return;
        event.preventDefault();
        event.stopPropagation();
        useWorkspace.getState().returnSidebar(view);
      }}
    >
      {shown.map(({ view, Icon, label }) => {
        const id = sidebarTabId(view);
        const tab = tabs.find((tab) => tab.id === id);
        const docked = !!tab;
        const expanded = docked
          ? !tab.hidden && panes.some((pane) => pane.activeId === id)
          : (view !== "tasks" && !!presentations[view]?.open) ||
            (visible && activeSidebar === view);
        return (
          <IconButton
            key={view}
            label={label}
            data-panel-trigger={view}
            active={expanded}
            aria-expanded={expanded}
            aria-controls={`sidebar-${view}`}
            onClick={() => void selectView(view)}
          >
            <Icon size={21} />
          </IconButton>
        );
      })}
      <span className="activitybar__spacer" />
      {showQuickAccess && (
        <IconButton
          data-tour="palette"
          label={t("palette.title")}
          onClick={() => useQuickAccess.getState().show(">")}
        >
          <Search size={21} />
        </IconButton>
      )}
      {showSettings && (
        <Menu
          label={t("nav.settings")}
          className="activitybar__settings"
          active={kind === "settings"}
          items={settingsMenuItems}
          menuClassName="activitybar-settings-menu"
          trigger={<Settings size={21} />}
        />
      )}
      {!shown.length && !showQuickAccess && !showSettings && (
        <IconButton
          label={t("sidebar.manageIcons")}
          data-activity-menu
          aria-haspopup="menu"
          onClick={(event) => openMenu(event.currentTarget)}
        >
          <MoreHorizontal size={21} />
        </IconButton>
      )}
    </nav>
  );
}
