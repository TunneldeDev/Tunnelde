import { Menu } from "@/components/ui/overlay/Menu";
import { useHostPanel } from "@/features/hosts/panel/context";
import type { Host } from "@/lib/api/types";
import { type DisplayHostColumn } from "@/lib/hosts/columns";
import type { OwnedHostDecoration } from "@/lib/plugins/hosts/hostList";
import type { PluginContextCommand } from "@/lib/plugins/services/contextCommand";
import { cn } from "@/lib/text/format";
import { useContextMenu } from "@/store/ui/contextMenu";
import { FileOutput, LoaderCircle, Network, Pencil, Star, Trash2 } from "lucide-react";
import { memo, useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import {
  HostDecorationBadges,
  HostDecorationDescription,
  HostDecorationIcon,
  NO_HOST_DECORATIONS,
} from "./HostDecorations";
import { HostRowFields } from "./HostRowFields";

export const HOST_MIME = "application/x-tunnelde-host";

export interface HostRowClick {
  /** React clears this ref when filtering or collapsing removes the clicked row. */
  row: RefObject<HTMLDivElement | null>;
  detail: number;
  connectRequested: boolean;
}

function repeatsRowClick(event: MouseEvent<HTMLDivElement>, previous: HostRowClick | null) {
  return (
    event.detail > 1 &&
    previous?.row.current === event.currentTarget &&
    event.detail === previous.detail + 1
  );
}

interface HostRowProps {
  host: Host;
  active: boolean;
  focused: boolean;
  onFocusRow: (id: string) => void;
  connecting: boolean;
  decorations?: OwnedHostDecoration[];
  lastRowClickRef: RefObject<HostRowClick | null>;
  depth?: number;
  canReorder: boolean;
  pluginCommands: readonly PluginContextCommand[];
  columns?: readonly DisplayHostColumn[];
  details: readonly DisplayHostColumn[];
}

export const HostRow = memo(function HostRow({
  host,
  active,
  focused,
  onFocusRow,
  connecting,
  decorations = NO_HOST_DECORATIONS,
  lastRowClickRef,
  depth = 0,
  canReorder,
  pluginCommands,
  columns,
  details,
}: HostRowProps) {
  const { t } = useTranslation();
  const { data, run, hostTarget, groupTarget } = useHostPanel();
  const groups = data.groups;
  const command = (
    operation:
      | "open"
      | "connect"
      | "monitor"
      | "sftp"
      | "edit"
      | "export"
      | "copySsh"
      | "copyAddress"
      | "installKey"
      | "favorite"
      | "delete"
      | "saveCopy"
      | "activate"
      | "importForwarding",
  ) => void run({ operation, host: hostTarget(host.id) });
  const importToForwarding = () => command("importForwarding");
  const openMenu = useContextMenu((state) => state.open);
  const [over, setOver] = useState<"before" | "after" | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (clickTimer.current) clearTimeout(clickTimer.current);
    },
    [],
  );

  const ssh = (host.protocol ?? "ssh") === "ssh";
  const builtinItems = [
    { label: t("host.open"), onSelect: () => command("open") },
    { label: t("terminal.connect"), onSelect: () => command("connect") },
    ...(ssh && !host.source
      ? [
          { label: t("sftp.title"), onSelect: () => command("sftp") },
          { label: t("monitor.open"), onSelect: () => command("monitor") },
        ]
      : []),
    {
      label: t("menu.edit"),
      separatorBefore: true,
      icon: <Pencil size={13} />,
      onSelect: () => command("edit"),
    },
    {
      label: t("hostTransfer.exportTitle"),
      icon: <FileOutput size={13} />,
      onSelect: () => command("export"),
    },
    ...(ssh ? [{ label: t("menu.copySsh"), onSelect: () => command("copySsh") }] : []),
    { label: t("menu.copyAddress"), onSelect: () => command("copyAddress") },
    ...(ssh
      ? [
          {
            label: t("forward.importSshHost"),
            icon: <Network size={13} />,
            onSelect: importToForwarding,
          },
        ]
      : []),
    ...(ssh
      ? [
          {
            label: t("connect.installKey"),
            separatorBefore: true,
            onSelect: () => command("installKey"),
          },
        ]
      : []),
    {
      label: t("menu.moveGroup"),
      onSelect: () => {
        const bounds = row.current?.getBoundingClientRect();
        openMenu(bounds?.left ?? 0, bounds?.bottom ?? 0, [
          {
            label: t("sidebar.ungrouped"),
            onSelect: () =>
              void run({
                operation: "moveToGroup",
                host: hostTarget(host.id),
                group: null,
                favorite: false,
              }),
          },
          ...groups.map((group) => ({
            label: group.name,
            onSelect: () =>
              void run({
                operation: "moveToGroup",
                host: hostTarget(host.id),
                group: groupTarget(group.id),
                favorite: false,
              }),
          })),
        ]);
      },
    },
    {
      label: host.favorite ? t("menu.unfavorite") : t("menu.favorite"),
      icon: <Star size={13} />,
      onSelect: () => command("favorite"),
    },
    ...pluginCommands.map((command) => ({
      label: command.title,
      description: command.pluginName,
      separatorBefore: command.first,
      onSelect: () =>
        void run({
          operation: "plugin",
          host: hostTarget(host.id),
          pluginId: command.pluginId,
          command: command.command,
          fingerprint: command.fingerprint ?? null,
        }),
    })),
    {
      label: t("menu.delete"),
      separatorBefore: true,
      icon: <Trash2 size={13} />,
      danger: true,
      onSelect: () => command("delete"),
    },
  ];

  const menuItems = host.source
    ? [
        { label: t("host.open"), onSelect: () => command("open") },
        { label: t("terminal.connect"), onSelect: () => command("connect") },
        { label: t("sftp.title"), onSelect: () => command("sftp") },
        { label: t("monitor.open"), onSelect: () => command("monitor") },
        {
          label: t("hostSources.saveCopy"),
          separatorBefore: true,
          onSelect: () => command("saveCopy"),
        },
        { label: t("menu.copySsh"), onSelect: () => command("copySsh") },
        { label: t("menu.copyAddress"), onSelect: () => command("copyAddress") },
        ...pluginCommands.map((command) => ({
          label: command.title,
          description: command.pluginName,
          separatorBefore: command.first,
          onSelect: () =>
            void run({
              operation: "plugin",
              host: hostTarget(host.id),
              pluginId: command.pluginId,
              command: command.command,
              fingerprint: command.fingerprint ?? null,
            }),
        })),
      ].filter(
        (item) =>
          ssh || ![t("sftp.title"), t("monitor.open"), t("menu.copySsh")].includes(item.label),
      )
    : builtinItems;
  const sourceBadge = host.source ? (
    <span
      className="host-decoration__badge"
      title={`${host.source.pluginName} · ${host.source.label}`}
    >
      {host.source.label}
    </span>
  ) : null;

  return (
    <div
      ref={row}
      className={cn("host-row", active && "is-active", focused && "is-focused", over && "is-drop")}
      style={{
        ...(depth > 0 ? { paddingLeft: 15 + depth * 12 } : {}),
        ...(over
          ? { boxShadow: `inset 0 ${over === "before" ? "2px" : "-2px"} 0 var(--td-accent)` }
          : {}),
      }}
      draggable={canReorder}
      onDragStart={(event) => {
        if (!canReorder) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData(HOST_MIME, host.id);
        event.dataTransfer.effectAllowed = "move";
        event.stopPropagation();
      }}
      onDragOver={(event) => {
        if (!canReorder || !event.dataTransfer.types.includes(HOST_MIME)) {
          return;
        }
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
        if (!canReorder || !dragged || dragged === host.id) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const bounds = event.currentTarget.getBoundingClientRect();
        void run({
          operation: "move",
          host: hostTarget(dragged),
          target: hostTarget(host.id),
          position: event.clientY < bounds.top + bounds.height / 2 ? "before" : "after",
        });
      }}
      onMouseDown={(event) => {
        if (event.button !== 0 || !repeatsRowClick(event, lastRowClickRef.current)) return;
        if (event.target instanceof Element && event.target.closest("button, [role='menu']"))
          return;
        // Prevent native text selection on repeated clicks on this row.
        event.preventDefault();
      }}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button, [role='menu']")) {
          lastRowClickRef.current = null;
          return;
        }
        const previous = lastRowClickRef.current;
        // Native click counts can carry across adjacent rows. Require the
        // preceding click to be on this row before treating it as a double click.
        const repeated = repeatsRowClick(event, previous);
        lastRowClickRef.current = {
          row,
          detail: event.detail,
          connectRequested: repeated,
        };
        onFocusRow(host.id);
        if (repeated) {
          if (!previous?.connectRequested) {
            if (clickTimer.current) clearTimeout(clickTimer.current);
            clickTimer.current = null;
            command("connect");
          }
          return;
        }
        if (data.activation === "details") {
          if (!active) command("activate");
        } else {
          if (clickTimer.current) clearTimeout(clickTimer.current);
          clickTimer.current = setTimeout(() => {
            clickTimer.current = null;
            void run({ operation: "activate", host: hostTarget(host.id) });
          }, 300);
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onFocusRow(host.id);
        openMenu(event.clientX, event.clientY, menuItems);
      }}
      role={columns ? "row" : "treeitem"}
      aria-busy={connecting || undefined}
      aria-selected={focused}
      id={`host-${host.id}`}
      data-host-id={host.id}
      data-tour={ssh && !host.source ? "ssh-host" : undefined}
      tabIndex={-1}
    >
      {columns ? (
        columns.map((column) => (
          <span
            key={column.key}
            role="gridcell"
            className={cn(
              "host-table__cell",
              column.key === "name" && "host-table__cell--name",
              column.type === "number" && "host-table__cell--number",
            )}
            title={
              column.values.get(host.id)?.tooltip ?? String(column.values.get(host.id)?.value ?? "")
            }
          >
            {column.key === "name" ? (
              <>
                <HostDecorationIcon items={decorations} />
                <span className="host-row__name">{host.name}</span>
                <HostDecorationBadges items={decorations} />
                {sourceBadge}
                {connecting ? (
                  <LoaderCircle
                    size={13}
                    className="host-row__connecting"
                    aria-label={t("connect.connecting")}
                    role="status"
                  />
                ) : null}
                {host.favorite ? (
                  <Star
                    size={11}
                    className="host-row__star"
                    fill="currentColor"
                    aria-hidden="true"
                  />
                ) : null}
                <span className="host-row__actions">
                  <Menu label={t("common.more")} items={menuItems} />
                </span>
              </>
            ) : (
              <span>
                {typeof column.values.get(host.id)?.value === "boolean"
                  ? t(column.values.get(host.id)?.value ? "hostFields.yes" : "hostFields.no")
                  : String(column.values.get(host.id)?.value ?? "—")}
              </span>
            )}
          </span>
        ))
      ) : (
        <>
          <span
            className="host-row__dot"
            style={host.color ? { background: host.color } : undefined}
            aria-hidden="true"
          />
          <span className="host-row__text">
            <span className="host-row__heading">
              <HostDecorationIcon items={decorations} />
              <span className="host-row__name">{host.name}</span>
              <HostDecorationBadges items={decorations} />
              {sourceBadge}
            </span>
            <HostRowFields hostId={host.id} columns={details} />
            <HostDecorationDescription items={decorations} />
          </span>
          {connecting ? (
            <LoaderCircle
              size={13}
              className="host-row__connecting"
              aria-label={t("connect.connecting")}
              role="status"
            />
          ) : null}
          {host.favorite ? (
            <Star size={11} className="host-row__star" fill="currentColor" aria-hidden="true" />
          ) : null}
          <span className="host-row__actions">
            <Menu label={t("common.more")} items={menuItems} />
          </span>
        </>
      )}
    </div>
  );
});
