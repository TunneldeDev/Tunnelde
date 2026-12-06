import {
  FileInput,
  FileOutput,
  ChevronRight,
  FolderClosed,
  FolderPlus,
  LoaderCircle,
  Pencil,
  Plus,
  Server,
  Star,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { usePanelViewState } from "@/lib/panels/viewState";
import { HostPanelScope, useHostPanel } from "@/features/hosts/panel/context";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "@/components/ui/form/Button";
import { HostSearch } from "@/components/layout/HostSearch";
import { buildHostTree, type HostGroupNode } from "@/lib/hosts/tree";
import { Menu } from "@/components/ui/overlay/Menu";
import { EmptyState } from "@/components/ui/display/Misc";
import { cn } from "@/lib/text/format";
import { useContextMenu } from "@/store/contextMenu";
import type { Group, Host } from "@/lib/api/types";
import { PanelHeader } from "@/components/layout/WorkbenchPanel";
import {
  builtinHostColumns,
  hostTableLayout,
  visibleHostColumns,
  sortHostRows,
  type DisplayHostColumn,
} from "@/lib/hosts/columns";
import { matchesHostQuery, parseHostQuery } from "@/lib/hosts/query";
import { HostListViewMenu, HostTableHeader } from "./HostTable";
import { HostRowFields } from "./HostRowFields";
import type { PluginContextCommand } from "@/lib/plugins/contextCommand";
import {
  HostDecorationBadges,
  HostDecorationDescription,
  HostDecorationIcon,
  NO_HOST_DECORATIONS,
} from "./HostDecorations";

const HOST_MIME = "application/x-tunnelde-host";

interface HostRowClick {
  row: HTMLDivElement;
  detail: number;
  connectRequested: boolean;
}

function repeatsRowClick(event: MouseEvent<HTMLDivElement>, previous: HostRowClick | null) {
  return (
    event.detail > 1 &&
    previous?.row === event.currentTarget &&
    event.detail === previous.detail + 1
  );
}

interface HostRowProps {
  host: Host;
  active: boolean;
  focused: boolean;
  onFocusRow: () => void;
  lastRowClickRef: RefObject<HostRowClick | null>;
  depth?: number;
  canReorder: boolean;
  pluginCommands: readonly PluginContextCommand[];
  columns?: readonly DisplayHostColumn[];
  details: readonly DisplayHostColumn[];
}

function HostRow({
  host,
  active,
  focused,
  onFocusRow,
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
  const connecting = data.connecting.includes(host.id);
  const decorations = data.decorations.find(([id]) => id === host.id)?.[1] ?? NO_HOST_DECORATIONS;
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
      | "activate",
  ) => void run({ operation, host: hostTarget(host.id) });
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

  const builtinItems = [
    { label: t("host.open"), onSelect: () => command("open") },
    { label: t("terminal.connect"), onSelect: () => command("connect") },
    { label: t("sftp.title"), onSelect: () => command("sftp") },
    { label: t("monitor.open"), onSelect: () => command("monitor") },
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
    { label: t("menu.copySsh"), onSelect: () => command("copySsh") },
    { label: t("menu.copyAddress"), onSelect: () => command("copyAddress") },
    {
      label: t("connect.installKey"),
      separatorBefore: true,
      onSelect: () => command("installKey"),
    },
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
      ]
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
          row: event.currentTarget,
          detail: event.detail,
          connectRequested: repeated,
        };
        onFocusRow();
        if (repeated) {
          if (!previous?.connectRequested) {
            if (clickTimer.current) clearTimeout(clickTimer.current);
            clickTimer.current = null;
            command("connect");
          }
          return;
        }
        if (data.activation === "details") command("activate");
        else {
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
        onFocusRow();
        openMenu(event.clientX, event.clientY, menuItems);
      }}
      role={columns ? "row" : "treeitem"}
      aria-busy={connecting || undefined}
      aria-selected={focused}
      id={`host-${host.id}`}
      data-host-id={host.id}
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
}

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
  readOnly?: boolean;
}

function GroupRow({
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
  readOnly = false,
}: GroupRowProps) {
  const { t } = useTranslation();
  const openMenu = useContextMenu((state) => state.open);
  const actions = [
    { label: t("menu.newHost"), icon: <Plus size={13} />, onSelect: onNewHost },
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
      className="group-row"
      style={{ paddingLeft: 8 + depth * 12 }}
      onClick={onToggle}
      onDragOver={(event) => {
        if (!canReorder || !event.dataTransfer.types.includes(HOST_MIME)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
      }}
      onDrop={(event) => {
        if (!canReorder) return;
        const id = event.dataTransfer.getData(HOST_MIME);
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
      {!readOnly && (
        <span className="group-row__actions">
          <Menu label={t("common.more")} items={actions} />
        </span>
      )}
    </div>
  );
}

export function HostTree() {
  const { data, remoteActions } = useHostPanel();
  return (
    <HostPanelScope data={data} requireRemote={remoteActions}>
      <HostTreeView />
    </HostPanelScope>
  );
}
function HostTreeView() {
  const { data, run, hostTarget, groupTarget } = useHostPanel();
  const lastRowClickRef = useRef<HostRowClick | null>(null);
  const pluginCommands = data.commands;
  const { t } = useTranslation();
  const groups = data.groups,
    hosts = data.hosts;
  const pluginColumns = useMemo(
    () => data.columns.map((column) => ({ ...column, values: new Map(column.values) })),
    [data.columns],
  );
  const preferences = data.preferences;
  const table = preferences.view === "table";
  const allColumns = useMemo(
    () => [
      ...builtinHostColumns(hosts, groups, {
        name: t("host.name"),
        address: t("host.address"),
        user: t("host.username"),
        port: t("host.port"),
        group: t("host.group"),
      }),
      ...pluginColumns,
    ],
    [hosts, groups, pluginColumns, t],
  );
  const columns = useMemo(
    () => visibleHostColumns(allColumns, preferences),
    [allColumns, preferences],
  );
  const activeHostId = data.activeHostId;
  const openHostDialog = () => void run({ operation: "newHost", group: null });
  const openGroupDialog = () => void run({ operation: "newGroup" });
  const moveToGroup = (id: string, groupId: string | null, favorite = false) =>
    void run({
      operation: "moveToGroup",
      host: hostTarget(id),
      group: groupTarget(groupId),
      favorite,
    });
  const [query, setQuery] = usePanelViewState(
    "hosts.query",
    "",
    (v): v is string => typeof v === "string",
  );
  const [collapsed, setCollapsed] = usePanelViewState<string[]>(
    "hosts.collapsed",
    [],
    (v): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string"),
  );
  const [searchCollapse, setSearchCollapse] = usePanelViewState(
    "hosts.searchCollapse",
    { query: "", ids: [] as string[] },
    (v): v is { query: string; ids: string[] } =>
      !!v &&
      typeof v === "object" &&
      "query" in v &&
      typeof v.query === "string" &&
      "ids" in v &&
      Array.isArray(v.ids) &&
      v.ids.every((x) => typeof x === "string"),
  );

  const tags = useMemo(
    () => Array.from(new Set(hosts.flatMap((host) => host.tags))).sort(),
    [hosts],
  );
  const tree = useMemo(
    () => buildHostTree(groups, sortHostRows(hosts, allColumns, preferences.sort), query.trim()),
    [groups, hosts, query, allColumns, preferences.sort],
  );
  const searching = query.trim().length > 0;
  const canReorder = !searching && !table && !preferences.sort;
  const tableHosts = useMemo(() => {
    const parsed = parseHostQuery(query);
    return sortHostRows(
      hosts.filter((host) => matchesHostQuery(host, parsed)),
      allColumns,
      preferences.sort,
    );
  }, [hosts, query, allColumns, preferences.sort]);

  const toggle = (id: string) => {
    if (searching) {
      setSearchCollapse((current) => {
        const ids = new Set(current.query === query ? current.ids : []);
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        return { query, ids: [...ids] };
      });
      return;
    }
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return [...next];
    });
  };

  const isEmpty = hosts.length === 0;

  const [focusId, setFocusId] = usePanelViewState<string | null>(
    "hosts.focus",
    null,
    (v): v is string | null => v === null || typeof v === "string",
  );
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const rows = Array.from(bodyRef.current?.querySelectorAll<HTMLElement>("[data-host-id]") ?? []);
    const row = rows.find((item) => item.dataset.hostId === focusId);
    row?.scrollIntoView?.({ block: "nearest" });
    if (focusId && !row) setFocusId(null);
  }, [focusId, query, collapsed, searchCollapse, hosts, groups, table, tableHosts, setFocusId]);

  const dropHandlers = (groupId: string | null, favorite = false) => ({
    onDragOver: (event: React.DragEvent<HTMLElement>) => {
      if (!canReorder || !event.dataTransfer.types.includes(HOST_MIME)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    onDrop: (event: React.DragEvent<HTMLElement>) => {
      if (!canReorder) return;
      const id = event.dataTransfer.getData(HOST_MIME);
      if (!id) return;
      event.preventDefault();
      event.stopPropagation();
      const host = hosts.find((item) => item.id === id);
      moveToGroup(id, favorite ? (host?.groupId ?? null) : groupId, favorite);
    },
  });

  const moveFocus = (delta: number) => {
    const rows = Array.from(bodyRef.current?.querySelectorAll<HTMLElement>("[data-host-id]") ?? []);
    if (rows.length === 0) {
      return;
    }
    const current = rows.findIndex((row) => row.dataset.hostId === focusId);
    const next =
      current < 0
        ? delta < 0
          ? rows.length - 1
          : 0
        : Math.min(rows.length - 1, Math.max(0, current + delta));
    const id = rows[next]?.dataset.hostId;
    if (id) {
      setFocusId(id);
    }
  };

  const onTreeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) {
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const rows = Array.from(
        bodyRef.current?.querySelectorAll<HTMLElement>("[data-host-id]") ?? [],
      );
      const id = (event.key === "Home" ? rows[0] : rows[rows.length - 1])?.dataset.hostId;
      if (id) {
        setFocusId(id);
      }
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && focusId) {
      const host = hosts.find((item) => item.id === focusId);
      if (host) {
        event.preventDefault();
        if (event.key === "Enter" && !event.repeat && !event.nativeEvent.isComposing)
          void run({ operation: "activate", host: hostTarget(host.id) });
      }
    }
  };

  const rowProps = (host: Host) => ({
    lastRowClickRef,
    details: columns,
    focused: focusId === host.id,
    canReorder: canReorder && !host.source,
    pluginCommands,
    onFocusRow: () => {
      setFocusId(host.id);
      bodyRef.current?.focus();
    },
  });

  const renderGroup = (
    { group, hosts: members, children, count }: HostGroupNode,
    depth = 0,
    readOnly = false,
  ): React.ReactNode => {
    const isCollapsed = searching
      ? searchCollapse.query === query && searchCollapse.ids.includes(group.id)
      : collapsed.includes(group.id);
    return (
      <div key={group.id} role="group">
        <GroupRow
          group={group}
          count={count}
          depth={depth}
          collapsed={isCollapsed}
          onToggle={() => toggle(group.id)}
          onNewHost={() => void run({ operation: "newHost", group: groupTarget(group.id) })}
          canReorder={canReorder && !readOnly}
          readOnly={readOnly}
          onDropHost={(id) => moveToGroup(id, group.id)}
          onRename={() => void run({ operation: "editGroup", group: groupTarget(group.id)! })}
          onDelete={() => void run({ operation: "deleteGroup", group: groupTarget(group.id)! })}
        />
        {!isCollapsed ? (
          <div
            className="host-tree__children"
            style={{ "--host-tree-depth": depth } as React.CSSProperties}
          >
            {members.map((host) => (
              <HostRow
                key={host.id}
                host={host}
                depth={depth + 1}
                active={host.id === activeHostId}
                {...rowProps(host)}
              />
            ))}
            {children.map((child) => renderGroup(child, depth + 1, readOnly))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="sidebar hosts-sidebar">
      <PanelHeader view="hosts">
        <Menu
          label={t("hostTransfer.addMenu")}
          trigger={<Plus size={15} />}
          items={[
            { label: t("sidebar.newHost"), onSelect: () => openHostDialog() },
            { label: t("sshImport.title"), onSelect: () => void run({ operation: "importSsh" }) },
            {
              label: t("hostTransfer.importTitle"),
              icon: <FileInput size={13} />,
              onSelect: () => void run({ operation: "import" }),
            },
          ]}
        />
        <IconButton
          size="sm"
          label={t("hostTransfer.exportTitle")}
          disabled={!hosts.some((host) => !host.source)}
          onClick={() => void run({ operation: "exportAll" })}
        >
          <FileOutput size={15} />
        </IconButton>
        <IconButton size="sm" label={t("sidebar.newGroup")} onClick={() => openGroupDialog()}>
          <FolderPlus size={15} />
        </IconButton>
        <HostListViewMenu columns={allColumns} />
      </PanelHeader>
      <div className="sidebar__search">
        <HostSearch
          query={query}
          tags={tags}
          onChange={(value) => {
            setQuery(value);
            setSearchCollapse({ query: value, ids: [] });
          }}
        />
      </div>

      <div
        ref={bodyRef}
        className={cn("sidebar__body", table && "host-table")}
        style={
          table
            ? ({
                "--host-columns": hostTableLayout(columns, preferences.widths).columns,
                "--host-table-width": `${hostTableLayout(columns, preferences.widths).minimum}px`,
              } as React.CSSProperties)
            : undefined
        }
        role={table ? "treegrid" : "tree"}
        aria-colcount={table ? columns.length : undefined}
        aria-rowcount={table ? tableHosts.length + 1 : undefined}
        aria-label={t("sidebar.hosts")}
        tabIndex={0}
        aria-activedescendant={focusId ? `host-${focusId}` : undefined}
        onKeyDown={onTreeKeyDown}
      >
        {table ? (
          <>
            <HostTableHeader columns={columns} allColumns={allColumns} />
            {tableHosts.map((host) => (
              <HostRow
                key={host.id}
                host={host}
                active={host.id === activeHostId}
                columns={columns}
                {...rowProps(host)}
              />
            ))}
            {isEmpty ? (
              <EmptyState
                icon={<Server size={22} />}
                title={t("sidebar.empty")}
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    leading={<Plus size={13} />}
                    onClick={() => openHostDialog()}
                  >
                    {t("sidebar.newHost")}
                  </Button>
                }
              />
            ) : !tableHosts.length ? (
              <p className="sidebar__note">{t(isEmpty ? "sidebar.empty" : "sidebar.noResults")}</p>
            ) : null}
          </>
        ) : (
          <>
            {isEmpty ? (
              <EmptyState
                icon={<Server size={22} />}
                title={t("sidebar.empty")}
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    leading={<Plus size={13} />}
                    onClick={() => openHostDialog()}
                  >
                    {t("sidebar.newHost")}
                  </Button>
                }
              />
            ) : null}

            {!isEmpty &&
            searching &&
            tree.favorites.length === 0 &&
            tree.ungrouped.length === 0 &&
            tree.groups.length === 0 ? (
              <p className="sidebar__note">{t("sidebar.noResults")}</p>
            ) : null}

            {tree.favorites.length > 0 || (!isEmpty && !searching) ? (
              <section className="tree-section" role="group" {...dropHandlers(null, true)}>
                <h2 className="tree-section__title">{t("sidebar.favorites")}</h2>
                {tree.favorites.map((host) => (
                  <HostRow
                    key={`fav-${host.id}`}
                    host={host}
                    active={host.id === activeHostId}
                    {...rowProps(host)}
                  />
                ))}
              </section>
            ) : null}

            {tree.sources.map((node) => (
              <section className="tree-section" key={node.group.id}>
                {renderGroup(node, 0, true)}
              </section>
            ))}
            {tree.groups.map((node) => (
              <section className="tree-section" key={node.group.id}>
                {renderGroup(node)}
              </section>
            ))}

            {tree.ungrouped.length > 0 || (!isEmpty && !searching) ? (
              <section className="tree-section" role="group" {...dropHandlers(null)}>
                {tree.groups.length > 0 || !searching ? (
                  <h2 className="tree-section__title">{t("sidebar.ungrouped")}</h2>
                ) : null}
                {tree.ungrouped.map((host) => (
                  <HostRow
                    key={host.id}
                    host={host}
                    active={host.id === activeHostId}
                    {...rowProps(host)}
                  />
                ))}
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
