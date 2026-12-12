import { startLocalPanelDrag, endLocalPanelDrag } from "@/lib/panels/local/localPanelDrag";
import { useLocalPanelScope } from "@/lib/panels/local/localWorkspaceScope";
import { localPanelMoveActions } from "@/lib/panels/local/localWorkspaceActions";
import { nativePanelMoveActions } from "@/lib/panels/native/windowMoves";
import { usePanelWindows } from "@/store/workspace/panelWindows";

import { canFloatPluginView } from "@/lib/plugins/workspace/presentation";
import { panelLocation, setPanelLocation } from "@/lib/panels/presentation/controller";
import { GripVertical } from "lucide-react";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Menu, type MenuAction } from "@/components/ui/overlay/Menu";
import { useContextMenu } from "@/store/ui/contextMenu";
import { useWorkspace } from "@/store/workspace";
import type { SidebarView } from "@/store/workspace/navigation";
import { SIDEBAR_MIME, sidebarTabId, TAB_MIME } from "@/lib/session/workspace/sidebarDock";

export function sidebarMoveActions(view: SidebarView, t: TFunction): MenuAction[] {
  if (usePanelWindows.getState().windowId !== "main") return nativePanelMoveActions(view, t);
  const workspace = useWorkspace.getState();
  const id = sidebarTabId(view);
  const docked = workspace.tabs.some((tab) => tab.id === id);
  return [
    ...nativePanelMoveActions(view, t),

    ...(canFloatPluginView(view)
      ? [{ label: t("panels.floatWindow"), onSelect: () => setPanelLocation(view, "floating") }]
      : []),
    ...(panelLocation(view) === "floating" && !docked
      ? [{ label: t("docking.returnToSidebar"), onSelect: () => setPanelLocation(view, "sidebar") }]
      : []),
    docked
      ? {
          label: t("docking.returnToSidebar"),
          onSelect: () => useWorkspace.getState().returnSidebar(view),
        }
      : {
          label: t("docking.moveToWorkspace"),
          onSelect: () => useWorkspace.getState().openSidebar(view),
        },
    ...(
      [
        ["moveLeft", "row", "before"],
        ["moveRight", "row", "after"],
        ["moveTop", "column", "before"],
        ["moveBottom", "column", "after"],
      ] as const
    ).map(([label, direction, position], index) => ({
      label: t(`docking.${label}`),
      separatorBefore: index === 0,
      onSelect: () => {
        const state = useWorkspace.getState();
        state.splitTab(id, direction, position, "root");
      },
    })),
  ];
}

export function SidebarDockControls({ view }: { view: SidebarView }) {
  const { t } = useTranslation();
  const local = useLocalPanelScope();
  usePanelWindows((state) => state.snapshot);
  const docked = useWorkspace((state) => state.tabs.some((tab) => tab.id === sidebarTabId(view)));
  return (
    <Menu
      label={t(
        local ? "common.more" : docked ? "docking.returnToSidebar" : "docking.moveToWorkspace",
      )}
      items={
        local
          ? [...nativePanelMoveActions(view, t), ...localPanelMoveActions(local.workspace, view, t)]
          : sidebarMoveActions(view, t)
      }
    />
  );
}

export function SidebarTitle({ view, children }: { view: SidebarView; children: ReactNode }) {
  const { t } = useTranslation();
  const local = useLocalPanelScope();
  return (
    <span
      className="sidebar__title sidebar-drag-title"
      draggable
      title={t("docking.dragHint")}
      onDragStart={(event) => {
        if (local) {
          startLocalPanelDrag(local.workspace, view, event.dataTransfer);
          return;
        }
        event.dataTransfer.setData(TAB_MIME, sidebarTabId(view));
        event.dataTransfer.setData(SIDEBAR_MIME, view);
        event.dataTransfer.effectAllowed = "move";
      }}
      onDragEnd={endLocalPanelDrag}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        useContextMenu
          .getState()
          .open(
            event.clientX,
            event.clientY,
            local
              ? [
                  ...nativePanelMoveActions(view, t),
                  ...localPanelMoveActions(local.workspace, view, t),
                ]
              : sidebarMoveActions(view, t),
            event.currentTarget,
          );
      }}
    >
      <GripVertical size={11} aria-hidden="true" />
      <span>{children}</span>
    </span>
  );
}
