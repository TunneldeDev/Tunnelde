import type { MenuAction } from "@/components/ui/overlay/Menu";

import { nativePanelMoveActions } from "@/lib/panels/native/windowMoves";

import { Columns2, GripVertical, LockKeyhole, LockKeyholeOpen, PanelTop, X } from "lucide-react";

import type { DragEvent } from "react";

import { useEffect, useRef, useState } from "react";

import { useTranslation } from "react-i18next";

import type { useFloatingPanel } from "../panels/useFloatingPanel";

import { TabBarContributions } from "./TabBarContributions";

import { FileTypeIcon } from "@/components/ui/display/FileTypeIcon";

import { useFileIconResolver } from "@/lib/files/icons";

import { IconButton } from "@/components/ui/form/Button";

import { Menu } from "@/components/ui/overlay/Menu";

import { sidebarMoveActions } from "@/components/layout/sidebar/SidebarDockControls";

import { canFloatTab } from "@/lib/plugins/workspace/presentation";

import { usePlugins } from "@/store/plugins";

import { cn } from "@/lib/text/format";

import { closeTab } from "@/lib/session/workspace/tabActions";

import { useContextMenu } from "@/store/ui/contextMenu";
import { TerminalAliasDialog } from "@/features/terminal/components/TerminalAliasDialog";
import { terminalTabTitle } from "@/store/workspace/terminalAlias";

import { useSettings } from "@/store/preferences/settings";

import { useNavigation } from "@/store/workspace/navigation";

import { isTauri } from "@/lib/api/ipc";

import { isWorkspaceDrag, readWorkspaceDrop } from "@/lib/session/drag/workspaceDrag";

import {
  SIDEBAR_MIME,
  sidebarLabel,
  sidebarTabId,
  sidebarViewOf,
  TAB_MIME,
} from "@/lib/session/workspace/sidebarDock";

import {
  useWorkspace,
  visibleWorkspaceLayout,
  type SplitDirection,
  type WorkspacePane,
  type WorkspaceTab,
} from "@/store/workspace";
import { ICONS, NAMED, NAV_KEYS, TabLabel, topCornerPane } from "./PaneTabLabel";
export function TabStrip({
  pane,
  geometry,
}: {
  pane: WorkspacePane;
  geometry?: ReturnType<typeof useFloatingPanel>;
}) {
  const resolveFileIcon = useFileIconResolver();
  usePlugins((state) => state.items);
  const { t } = useTranslation();
  const tabs = useWorkspace((state) => state.tabs);
  const activate = useWorkspace((state) => state.activate);
  const togglePin = useWorkspace((state) => state.togglePin);
  const keepTab = useWorkspace((state) => state.keepTab);
  const reorderTab = useWorkspace((state) => state.reorderTab);
  const moveTab = useWorkspace((state) => state.moveTab);
  const closeOthers = useWorkspace((state) => state.closeOthers);
  const splitTab = useWorkspace((state) => state.splitTab);
  const panes = useWorkspace((state) => state.panes);
  const openMenu = useContextMenu((state) => state.open);
  const closePane = useWorkspace((state) => state.closePane);
  const togglePaneLock = useWorkspace((state) => state.togglePaneLock);
  const paneCount = panes.length;
  const storedLayout = useWorkspace((state) => state.layout);
  const layout = visibleWorkspaceLayout(storedLayout, panes, tabs);
  const compact = useSettings((state) => state.settings.titleBarStyle === "compact");
  const mac = useSettings((state) => state.info?.os === "macos");
  const sidebarRequested = useNavigation((state) => state.sidebarVisible);
  const activeSidebar = useNavigation((state) => state.activeSidebar);
  const sidebarOpen =
    sidebarRequested && !tabs.some((tab) => tab.id === sidebarTabId(activeSidebar));
  const reserveControls =
    !pane.floating && isTauri() && compact && !mac && topCornerPane(layout, "right") === pane.id;
  const reserveTrafficLights =
    !pane.floating &&
    isTauri() &&
    compact &&
    mac &&
    !sidebarOpen &&
    topCornerPane(layout, "left") === pane.id;
  const nativeWindowDrag = isTauri() && compact && !pane.floating;
  const [before, setBefore] = useState<string | null>(null);
  const [editingAlias, setEditingAlias] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const reveal = () =>
      element
        .querySelector<HTMLElement>('[aria-selected="true"]')
        ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reveal);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [pane.activeId]);

  const items = pane.tabIds
    .map((id) => tabs.find((tab) => tab.id === id))
    .filter((tab): tab is WorkspaceTab => Boolean(tab && !tab.hidden));
  const tabTitle = (tab: WorkspaceTab) =>
    tab.kind === "sidebar"
      ? sidebarLabel(sidebarViewOf(tab.id) ?? "hosts", t)
      : NAMED.includes(tab.kind)
        ? terminalTabTitle(tab.title, tab.terminalAlias)
        : t(NAV_KEYS[tab.kind as keyof typeof NAV_KEYS]);

  const aliasTab = items.find((tab) => tab.kind === "terminal" && tab.id === editingAlias);
  const aliasActions = (tab?: WorkspaceTab): MenuAction[] =>
    tab?.kind === "terminal"
      ? [{ label: t("tab.renameTerminal"), onSelect: () => setEditingAlias(tab.id) }]
      : [];
  const requestClose = (tab: WorkspaceTab) => closeTab(tab);
  const activeTab = items.find((tab) => tab.id === pane.activeId);
  // The public contribution kind is independent of the workbench's store kind.
  const contributionContext = activeTab
    ? {
        tabId: activeTab.id,
        tabKind: activeTab.kind === "pluginView" ? "plugin" : activeTab.kind,
        paneId: pane.id,
      }
    : null;
  const activeSidebarView = activeTab?.kind === "sidebar" ? sidebarViewOf(activeTab.id) : null;
  const focusActiveTab = () => {
    // A split/close may unmount this strip. Scope the deferred focus to the
    // surviving workbench root, never a later unrelated document/render tree.
    let root: HTMLElement | null = strip.current?.closest(".pane")?.parentElement ?? null;
    for (let parent = strip.current?.parentElement; parent; parent = parent.parentElement) {
      if (parent.classList.contains("pane-layout")) root = parent.parentElement;
      if (parent.classList.contains("workspace")) {
        root = parent;
        break;
      }
    }
    const activeId = useWorkspace.getState().activeId;
    requestAnimationFrame(() => {
      if (!root?.isConnected || useWorkspace.getState().activeId !== activeId) return;
      Array.from(root.querySelectorAll<HTMLElement>("[data-tab-id]"))
        .find((element) => element.dataset.tabId === activeId)
        ?.focus({ preventScroll: true });
    });
  };
  const splitActive = (direction: SplitDirection) => {
    if (!activeTab || items.length < 2) return;
    splitTab(activeTab.id, direction);
    focusActiveTab();
  };
  const closeGroup = () => {
    closePane(pane.id);
    focusActiveTab();
  };

  const dropIndex = (event: DragEvent<HTMLDivElement>): string | null => {
    const elements = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-tab-id]"));
    for (const element of elements) {
      const rect = element.getBoundingClientRect();
      if (event.clientX < rect.left + rect.width / 2) {
        return element.dataset.tabId ?? null;
      }
    }
    return null;
  };

  // Empty workspaces remain drop targets, not empty tab toolbars. Compact
  // native chrome still needs its reserved drag/control area to stay reachable.
  if (!items.length) {
    return reserveControls || reserveTrafficLights ? (
      <div className="pane__empty-chrome" data-tauri-drag-region aria-hidden="true" />
    ) : null;
  }

  return (
    <div
      className={cn(
        "pane__header",
        geometry && "pane__header--movable",
        reserveControls && "has-window-controls",
        reserveTrafficLights && "has-native-window-controls",
      )}
      {...geometry?.handle("move")}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget || event.target === strip.current)
          geometry?.handle("move").onPointerDown(event);
      }}
      onKeyDown={undefined}
    >
      {geometry && (
        <IconButton
          size="sm"
          className="pane__float-grip"
          label={t("panels.moveHint")}
          {...geometry.handle("move")}
          onDoubleClick={geometry.reset}
        >
          <GripVertical size={13} />
        </IconButton>
      )}
      {contributionContext ? (
        <TabBarContributions placement="leading" context={contributionContext} />
      ) : null}
      <div
        ref={strip}
        className={cn("pane__tabs", dropActive && before === null && "is-drop-end")}
        role="tablist"
        data-tauri-drag-region={nativeWindowDrag ? "deep" : undefined}
        onDragOver={(event) => {
          if (!isWorkspaceDrag(event.dataTransfer)) {
            return;
          }
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDropActive(true);
          const rect = event.currentTarget.getBoundingClientRect();
          if (event.clientX < rect.left + 36) event.currentTarget.scrollLeft -= 18;
          if (event.clientX > rect.right - 36) event.currentTarget.scrollLeft += 18;
          setBefore(dropIndex(event));
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setBefore(null);
            setDropActive(false);
          }
        }}
        onDrop={(event) => {
          const target = dropIndex(event);
          setBefore(null);
          setDropActive(false);
          const dropped = readWorkspaceDrop(event.dataTransfer);
          if (!dropped) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          if (pane.tabIds.includes(dropped.tabId)) {
            reorderTab(dropped.tabId, target);
          } else {
            moveTab(dropped.tabId, pane.id, target);
          }
          dropped.finish();
        }}
      >
        {items.map((tab) => {
          const Icon = ICONS[tab.kind];
          const active = tab.id === pane.activeId;
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              role="tab"
              aria-selected={active}
              title={tab.preview ? `${tabTitle(tab)} · ${t("tab.previewHint")}` : tabTitle(tab)}
              tabIndex={active ? 0 : -1}
              draggable
              className={cn(
                "td-tab",
                active && "is-active",
                tab.pinned && "is-pinned",
                tab.preview && "is-preview",
                before === tab.id && "is-drop-before",
              )}
              onDragStart={(event) => {
                keepTab(tab.id);
                event.dataTransfer.setData(TAB_MIME, tab.id);
                const sidebar = tab.kind === "sidebar" ? sidebarViewOf(tab.id) : null;
                if (sidebar) event.dataTransfer.setData(SIDEBAR_MIME, sidebar);
                event.dataTransfer.effectAllowed = "move";
              }}
              onClick={() => {
                if (active && tab.preview) keepTab(tab.id);
                activate(tab.id);
              }}
              onAuxClick={(event) => {
                if (event.button === 1) {
                  event.preventDefault();
                  requestClose(tab);
                }
              }}
              onDoubleClick={(event) => {
                if (event.target instanceof Element && event.target.closest("button")) return;
                keepTab(tab.id);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const items: MenuAction[] = [
                  {
                    label: t("tab.keepOpen"),
                    disabled: !tab.preview,
                    onSelect: () => keepTab(tab.id),
                  },
                  {
                    label: t(tab.pinned ? "tab.unpin" : "tab.pin"),
                    onSelect: () => togglePin(tab.id),
                  },
                  ...aliasActions(tab),
                  { label: t("tab.close"), onSelect: () => requestClose(tab) },
                  { label: t("tab.closeOthers"), onSelect: () => closeOthers(tab.id) },
                  {
                    label: t("tab.splitRight"),
                    separatorBefore: true,
                    onSelect: () => splitTab(tab.id, "row"),
                  },
                  { label: t("tab.splitDown"), onSelect: () => splitTab(tab.id, "column") },
                ];
                const sidebar = tab.kind === "sidebar" ? sidebarViewOf(tab.id) : null;
                if (sidebar)
                  items.push({
                    label: t("docking.returnToSidebar"),
                    separatorBefore: true,
                    onSelect: () => useWorkspace.getState().returnSidebar(sidebar),
                  });
                if (!sidebar && !pane.floating && canFloatTab(tab))
                  items.push({
                    label: t("panels.floatWindow"),
                    separatorBefore: true,
                    onSelect: () => useWorkspace.getState().floatTab(tab.id),
                  });
                if (pane.floating)
                  items.push({
                    label: t("docking.moveToWorkspace"),
                    separatorBefore: true,
                    onSelect: () => useWorkspace.getState().dockPane(pane.id),
                  });
                if (panes.length > 1 && !pane.floating) {
                  items.push({
                    label: t("tab.closePane"),
                    separatorBefore: true,
                    onSelect: closeGroup,
                  });
                }
                if (
                  ["terminal", "rdp", "sftp", "editor", "host", "settings", "updates"].includes(
                    tab.kind,
                  )
                )
                  items.push(...nativePanelMoveActions(tab.id, t));
                openMenu(event.clientX, event.clientY, items, event.currentTarget);
              }}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                const index = items.findIndex((item) => item.id === tab.id);
                const destination =
                  event.key === "ArrowLeft"
                    ? items[(index - 1 + items.length) % items.length]
                    : event.key === "ArrowRight"
                      ? items[(index + 1) % items.length]
                      : event.key === "Home"
                        ? items[0]
                        : event.key === "End"
                          ? items[items.length - 1]
                          : undefined;
                if (destination) {
                  event.preventDefault();
                  activate(destination.id);
                  const element = Array.from(
                    strip.current?.querySelectorAll<HTMLElement>("[data-tab-id]") ?? [],
                  ).find((item) => item.dataset.tabId === destination.id);
                  element?.focus();
                  return;
                }
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  activate(tab.id);
                  if (event.key === "Enter") keepTab(tab.id);
                }
              }}
            >
              {tab.kind === "editor" ? (
                <FileTypeIcon icon={resolveFileIcon(tab.title)} size={16} />
              ) : (
                <Icon size={13} />
              )}
              <span className="td-tab__label">
                <TabLabel tab={tab} />
              </span>
              <button
                type="button"
                className="td-tab__close"
                aria-label={t("tab.close")}
                title={t("tab.close")}
                onClick={(event) => {
                  event.stopPropagation();
                  requestClose(tab);
                }}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>
      {contributionContext ? <TabBarContributions context={contributionContext} /> : null}
      {activeSidebarView ? <TabBarBusinessActions view={activeSidebarView} /> : null}
      <div className="pane__actions">
        {pane.floating && (
          <IconButton
            size="sm"
            label={t("docking.moveToWorkspace")}
            onClick={() => useWorkspace.getState().dockPane(pane.id)}
          >
            <PanelTop size={13} />
          </IconButton>
        )}

        <IconButton
          label={t(pane.locked ? "tab.unlockPane" : "tab.lockPane")}
          size="sm"
          className={pane.locked ? "is-locked" : undefined}
          aria-pressed={!!pane.locked}
          onClick={() => togglePaneLock(pane.id)}
        >
          {pane.locked ? <LockKeyhole size={13} /> : <LockKeyholeOpen size={13} />}
        </IconButton>
        {items.length > 1 ? (
          <IconButton
            label={t("tab.splitRight")}
            size="sm"
            className="pane__split"
            onClick={() => splitActive("row")}
          >
            <Columns2 size={14} />
          </IconButton>
        ) : null}
        <Menu
          label={t("common.more")}
          items={[
            ...(items.length > 1
              ? items.map((tab) => ({
                  label: tabTitle(tab),
                  checked: tab.id === pane.activeId,
                  onSelect: () => activate(tab.id),
                }))
              : []),
            {
              label: t("tab.close"),
              separatorBefore: items.length > 1,
              disabled: !activeTab,
              onSelect: () => {
                if (activeTab) requestClose(activeTab);
              },
            },
            ...aliasActions(activeTab),
            {
              label: t("tab.splitRight"),
              separatorBefore: true,
              disabled: items.length < 2,
              onSelect: () => splitActive("row"),
            },
            {
              label: t("tab.splitDown"),
              disabled: items.length < 2,
              onSelect: () => splitActive("column"),
            },
            {
              label: t("tab.closeOthers"),
              separatorBefore: true,
              disabled: !activeTab || items.length < 2,
              onSelect: () => {
                if (activeTab) closeOthers(activeTab.id);
              },
            },
            {
              label: t(pane.locked ? "tab.unlockPane" : "tab.lockPane"),
              separatorBefore: true,
              onSelect: () => togglePaneLock(pane.id),
            },
            ...(!activeSidebarView && activeTab && !pane.floating && canFloatTab(activeTab)
              ? [
                  {
                    label: t("panels.floatWindow"),
                    separatorBefore: true,
                    onSelect: () => useWorkspace.getState().floatTab(activeTab.id),
                  },
                ]
              : []),
            ...(geometry ? [{ label: t("panels.resetLayout"), onSelect: geometry.reset }] : []),
            ...(activeSidebarView
              ? sidebarMoveActions(activeSidebarView, t).map((action, index) => ({
                  ...action,
                  separatorBefore: index === 0 || action.separatorBefore,
                }))
              : []),
            ...(paneCount > 1 && !pane.floating
              ? [{ label: t("tab.closePane"), separatorBefore: true, onSelect: closeGroup }]
              : []),
          ]}
        />
      </div>
      {aliasTab && (
        <TerminalAliasDialog
          key={aliasTab.id}
          title={aliasTab.title}
          alias={aliasTab.terminalAlias}
          save={(value) => useWorkspace.getState().setTerminalAlias(aliasTab.id, value)}
          close={() => setEditingAlias(null)}
        />
      )}
    </div>
  );
}

import { TabBarBusinessActions } from "./PaneTabLabel";
