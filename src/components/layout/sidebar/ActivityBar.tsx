import {
  Blocks,
  Bot,
  Folder,
  Keyboard,
  ListTodo,
  MessageCircle,
  MessageSquare,
  Network,
  Plug,
  Server,
  Settings,
  Search,
  Palette,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";
import { togglePanelAt } from "@/lib/panels/presentation/controller";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/form/Button";
import { useNavigation } from "@/store/workspace/navigation";
import { useWorkspace } from "@/store/workspace";
import { useContextMenu } from "@/store/ui/contextMenu";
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
    { view: "hosts", Icon: Server },
    { view: "forwarding", Icon: Network },
    { view: "tasks", Icon: ListTodo },
    { view: "knownHosts", Icon: ShieldCheck },
    { view: "plugins", Icon: Blocks },
    ...pluginSidebars(plugins).map((view) => ({
      view: view.view,
      Icon:
        PLUGIN_ICONS[view.icon as keyof typeof PLUGIN_ICONS] ??
        (view.kind === "chat" ? Bot : Blocks),
    })),
  ] satisfies { view: SidebarView; Icon: typeof Server }[];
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
      className="activitybar"
      aria-label={t("nav.workspace")}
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
      {views.map(({ view, Icon }) => {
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
            label={sidebarLabel(view, t)}
            data-panel-trigger={view}
            active={expanded}
            aria-expanded={expanded}
            aria-controls={`sidebar-${view}`}
            onClick={() => void selectView(view)}
            onContextMenu={(event) => {
              event.preventDefault();
              useContextMenu
                .getState()
                .open(
                  event.clientX,
                  event.clientY,
                  sidebarMoveActions(view, t),
                  event.currentTarget,
                );
            }}
          >
            <Icon size={21} />
          </IconButton>
        );
      })}
      <span className="activitybar__spacer" />
      <IconButton label={t("palette.title")} onClick={() => useQuickAccess.getState().show(">")}>
        <Search size={21} />
      </IconButton>
      <Menu
        label={t("nav.settings")}
        active={kind === "settings"}
        items={settingsMenuItems}
        menuClassName="activitybar-settings-menu"
        trigger={<Settings size={21} />}
      />
    </nav>
  );
}
