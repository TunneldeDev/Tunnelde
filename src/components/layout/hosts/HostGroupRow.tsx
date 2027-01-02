import { ChevronRight, FolderClosed, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Menu, type MenuAction } from "@/components/ui/overlay/Menu";
import type { Group } from "@/lib/api/types";
import { cn } from "@/lib/text/format";
import { useContextMenu } from "@/store/ui/contextMenu";
import { HOST_MIME } from "./HostRow";

export const GROUP_MIME = "application/x-tunnelde-host-group";

interface GroupRowProps {
  group: Group;
  count: number;
  depth?: number;
  collapsed: boolean;
  onToggle: () => void;
  onNewHost: () => void;
  onRename: () => void;
  onDelete: () => void;
  canReorder: boolean;
  onDropHost: (id: string) => void;
  onDropGroup: (id: string, position: "before" | "after") => void;
  readOnly?: boolean;
  extraActions?: MenuAction[];
  tools?: ReactNode;
  menuLabel?: string;
}

export function GroupRow({
  group,
  count,
  depth = 0,
  collapsed,
  onToggle,
  onNewHost,
  onRename,
  onDelete,
  canReorder,
  onDropHost,
  onDropGroup,
  readOnly = false,
  extraActions = [],
  tools,
  menuLabel,
}: GroupRowProps) {
  const { t } = useTranslation();
  const openMenu = useContextMenu((state) => state.open);
  const [over, setOver] = useState<"before" | "after" | null>(null);
  const actions: MenuAction[] = [
    { label: t("menu.newHost"), icon: <Plus size={13} />, onSelect: onNewHost },
    ...extraActions,
    {
      label: t("menu.rename"),
      separatorBefore: true,
      icon: <Pencil size={13} />,
      onSelect: onRename,
    },
    {
      label: t("menu.delete"),
      separatorBefore: true,
      icon: <Trash2 size={13} />,
      danger: true,
      onSelect: onDelete,
    },
  ];
  return (
    <div
      className={cn("group-row", over && "is-drop")}
      style={{
        paddingLeft: 8 + depth * 12,
        ...(over
          ? { boxShadow: `inset 0 ${over === "before" ? "2px" : "-2px"} 0 var(--td-accent)` }
          : {}),
      }}
      draggable={canReorder}
      onDragStart={(event) => {
        if (
          !canReorder ||
          (event.target instanceof Element && event.target.closest("button, [role='menu']"))
        ) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData(GROUP_MIME, group.id);
        event.dataTransfer.effectAllowed = "move";
        event.stopPropagation();
      }}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button, [role='menu']"))
          return;
        onToggle();
      }}
      onDragOver={(event) => {
        const isGroup = event.dataTransfer.types.includes(GROUP_MIME);
        const isHost = event.dataTransfer.types.includes(HOST_MIME);
        if (!canReorder || (!isGroup && !isHost)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        if (isGroup) {
          const bounds = event.currentTarget.getBoundingClientRect();
          setOver(event.clientY < bounds.top + bounds.height / 2 ? "before" : "after");
        }
      }}
      onDragLeave={() => setOver(null)}
      onDrop={(event) => {
        const groupId = event.dataTransfer.getData(GROUP_MIME);
        if (groupId) {
          setOver(null);
          if (!canReorder || groupId === group.id) return;
          event.preventDefault();
          event.stopPropagation();
          const bounds = event.currentTarget.getBoundingClientRect();
          onDropGroup(groupId, event.clientY < bounds.top + bounds.height / 2 ? "before" : "after");
          return;
        }
        if (!canReorder) return;
        const id = event.dataTransfer.getData(HOST_MIME);
        setOver(null);
        if (!id) return;
        event.preventDefault();
        event.stopPropagation();
        onDropHost(id);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!readOnly) openMenu(event.clientX, event.clientY, actions, event.currentTarget);
      }}
      role="button"
      tabIndex={0}
      aria-expanded={!collapsed}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (
          event.key === "Enter" ||
          event.key === " " ||
          (event.key === "ArrowRight" && collapsed) ||
          (event.key === "ArrowLeft" && !collapsed)
        ) {
          event.preventDefault();
          event.stopPropagation();
          onToggle();
        }
      }}
    >
      <ChevronRight size={12} className={cn("group-row__chevron", !collapsed && "is-open")} />
      <FolderClosed size={13} className="group-row__icon" />
      <span className="group-row__name">{group.name}</span>
      <span className="group-row__count">{count}</span>
      {tools}
      {!readOnly && (
        <span className="group-row__actions">
          <Menu label={menuLabel ?? t("common.more")} items={actions} />
        </span>
      )}
    </div>
  );
}
