import { FolderInput, Star } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { HOST_MIME } from "@/components/layout/hosts/HostRow";
import { HostRowFields } from "@/components/layout/hosts/HostRowFields";
import { Menu, type MenuAction } from "@/components/ui/overlay/Menu";
import type { Group } from "@/lib/api/types";
import type { DisplayHostColumn } from "@/lib/hosts/columns";
import { cn } from "@/lib/text/format";
import { useContextMenu } from "@/store/ui/contextMenu";
import type { ForwardingListHost } from "../model/sidebarHosts";
import type { SidebarForwardingHostStatus } from "../runtime/sidebarForwardingData";
import {
  batchCommands,
  BatchButton,
  type ForwardingOrganization,
  type SidebarBatch,
} from "./ForwardingSidebarTools";

interface RowProps<H extends ForwardingListHost> {
  host: H;
  active: boolean;
  status?: SidebarForwardingHostStatus;
  groups: readonly Group[];
  groupPaths: ReadonlyMap<string, string>;
  columns: DisplayHostColumn[];
  table: boolean;
  depth?: number;
  batch?: SidebarBatch;
  organize?: ForwardingOrganization;
  hostActions?: (host: H) => MenuAction[];
  onOpenHost: (host: H) => void;
  onMoveHost?: (dragId: string, targetId: string, position: "before" | "after") => void;
}

export function ForwardingHostRow<H extends ForwardingListHost>({
  host,
  active,
  status,
  groups,
  groupPaths,
  columns,
  table,
  depth = 0,
  batch,
  organize,
  hostActions,
  onOpenHost,
  onMoveHost,
}: RowProps<H>) {
  const { t } = useTranslation();
  const openMenu = useContextMenu((state) => state.open);
  const [over, setOver] = useState<"before" | "after" | null>(null);
  const buttonId = useId();
  const detailsId = useId();
  const commands = batchCommands(batch, [host.id], t, host.name);
  const actions: MenuAction[] = commands.map(({ rowLabel, ...command }) => ({
    ...command,
    label: rowLabel,
    ariaLabel: `${rowLabel} · ${host.name}`,
  }));
  if (organize) {
    actions.push(
      {
        label: t(host.favorite ? "menu.unfavorite" : "menu.favorite"),
        icon: <Star size={13} />,
        onSelect: () => organize.toggleFavorite(host.id),
      },
      {
        label: t("menu.moveGroup"),
        icon: <FolderInput size={13} />,
        onSelect: () => {
          const anchor = document.getElementById(buttonId);
          if (!anchor) return;
          const bounds = anchor.getBoundingClientRect();
          openMenu(
            bounds.left,
            bounds.bottom,
            [
              {
                label: t("sidebar.ungrouped"),
                onSelect: () => organize.moveToGroup(host.id, null),
              },
              ...groups.map((group) => ({
                label: groupPaths.get(group.id) ?? group.name,
                onSelect: () => organize.moveToGroup(host.id, group.id),
              })),
            ],
            anchor,
          );
        },
      },
    );
  }
  actions.push(...(hostActions?.(host) ?? []));
  const menuActions = actions.map((action) => ({ ...action, wrapLabel: true }));
  const running = (status?.runningCount ?? 0) + (status?.proxyRunningCount ?? 0);
  const pending = !!(status?.startingCount || status?.retryingCount);
  const summary = running ? `${running} ${t("forward.running")}` : "";
  const endpoint = [host.host, host.username, host.port, ...(host.tags ?? [])]
    .filter(Boolean)
    .join(" · ");
  const content = (
    <>
      <button
        id={buttonId}
        type="button"
        className="forwarding-panel__host-button"
        aria-current={active ? "page" : undefined}
        aria-label={[host.name, summary].filter(Boolean).join(" ")}
        aria-describedby={detailsId}
        title={[host.name, endpoint, summary].filter(Boolean).join("\n")}
        onClick={() => onOpenHost(host)}
      >
        {!table && (
          <span
            className="host-row__dot"
            style={host.color ? { background: host.color } : undefined}
            aria-hidden="true"
          />
        )}
        <span className="host-row__text">
          <span className="host-row__heading">
            <span className="host-row__name">{host.name}</span>
            {host.favorite && (
              <Star size={11} className="host-row__star" fill="currentColor" aria-hidden="true" />
            )}
          </span>
          {!table && <HostRowFields hostId={host.id} columns={columns} />}
          <span className="td-sr-only" id={detailsId}>
            {endpoint}
          </span>
        </span>
        {!!summary && (
          <span className="forwarding-panel__running" title={summary}>
            {running}
          </span>
        )}
        {pending && (
          <span
            className="forwarding-panel__pending"
            role="status"
            aria-label={t(status?.startingCount ? "forward.starting" : "forward.retrying")}
          />
        )}
      </button>
      <BatchButton action={commands[0]} />
      {actions.length > 0 && (
        <span className="host-row__actions">
          <Menu label={`${t("common.more")} · ${host.name}`} items={menuActions} />
        </span>
      )}
    </>
  );
  return (
    <div
      className={cn("host-row", "forwarding-panel__host", active && "is-active", over && "is-drop")}
      role={table ? "row" : undefined}
      data-forwarding-host-id={host.id}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button,[role='menu']")) return;
        onOpenHost(host);
      }}
      draggable={!!onMoveHost}
      style={{
        ...(depth ? { paddingLeft: 15 + depth * 12 } : {}),
        ...(over
          ? { boxShadow: `inset 0 ${over === "before" ? "2px" : "-2px"} 0 var(--td-accent)` }
          : {}),
      }}
      onDragStart={(event) => {
        if (
          !onMoveHost ||
          (event.target instanceof Element &&
            event.target.closest("button, [role='menu']") &&
            !event.target.closest(".forwarding-panel__host-button"))
        ) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData(HOST_MIME, host.id);
        event.dataTransfer.effectAllowed = "move";
        event.stopPropagation();
      }}
      onDragOver={(event) => {
        if (!onMoveHost || !event.dataTransfer.types.includes(HOST_MIME)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        const bounds = event.currentTarget.getBoundingClientRect();
        setOver(event.clientY < bounds.top + bounds.height / 2 ? "before" : "after");
      }}
      onDragLeave={() => setOver(null)}
      onDrop={(event) => {
        const dragged = event.dataTransfer.getData(HOST_MIME);
        setOver(null);
        if (!onMoveHost || !dragged || dragged === host.id) return;
        event.preventDefault();
        event.stopPropagation();
        const bounds = event.currentTarget.getBoundingClientRect();
        onMoveHost(
          dragged,
          host.id,
          event.clientY < bounds.top + bounds.height / 2 ? "before" : "after",
        );
      }}
      onContextMenu={(event) => {
        if (!actions.length) return;
        event.preventDefault();
        event.stopPropagation();
        openMenu(
          event.clientX,
          event.clientY,
          menuActions,
          event.currentTarget.querySelector("button"),
        );
      }}
    >
      {table
        ? columns.map((column) => {
            const value = String(column.values.get(host.id)?.value ?? "");
            return (
              <span
                key={column.key}
                role="gridcell"
                title={value}
                className={cn(
                  "host-table__cell",
                  column.key === "name" && "host-table__cell--name",
                  column.type === "number" && "host-table__cell--number",
                )}
              >
                {column.key === "name" ? content : <span>{value}</span>}
              </span>
            );
          })
        : content}
    </div>
  );
}
