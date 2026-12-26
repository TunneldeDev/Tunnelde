import { HostPanelScope, useHostPanel } from "@/features/hosts/panel/context";
import { usePanelViewState } from "@/lib/panels/state/viewState";
import {
  ChevronRight,
  FileInput,
  FileOutput,
  FolderClosed,
  LayoutDashboard,
  FolderPlus,
  Pencil,
  Plus,
  Server,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { HostSearch } from "@/components/layout/hosts/HostSearch";
import { PanelHeader } from "@/components/layout/panels/WorkbenchPanel";
import { EmptyState } from "@/components/ui/display/Misc";
import { Button, IconButton } from "@/components/ui/form/Button";
import { Menu } from "@/components/ui/overlay/Menu";
import type { Group, Host } from "@/lib/api/types";
import {
  builtinHostColumns,
  hostTableLayout,
  sortHostRows,
  visibleHostColumns,
} from "@/lib/hosts/columns";
import { matchesHostQuery, parseHostQuery } from "@/lib/hosts/query";
import { buildHostTree, type HostGroupNode } from "@/lib/hosts/tree";
import { cn } from "@/lib/text/format";
import { useContextMenu } from "@/store/ui/contextMenu";
import { HOST_MIME, HostRow, type HostRowClick } from "./HostRow";
import { HostListViewMenu, HostTableHeader } from "./HostTable";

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
  const decorations = useMemo(() => new Map(data.decorations), [data.decorations]);
  const connecting = useMemo(() => new Set(data.connecting), [data.connecting]);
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
        protocol: t("host.protocol"),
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

  const tree = useMemo(
    () =>
      table
        ? null
        : buildHostTree(groups, sortHostRows(hosts, allColumns, preferences.sort), query.trim()),
    [table, groups, hosts, query, allColumns, preferences.sort],
  );
  const searching = query.trim().length > 0;
  const canReorder = !searching && !table && !preferences.sort;
  const tableHosts = useMemo(() => {
    if (!table) return [];
    const parsed = parseHostQuery(query);
    return sortHostRows(
      hosts.filter((host) => matchesHostQuery(host, parsed)),
      allColumns,
      preferences.sort,
    );
  }, [table, hosts, query, allColumns, preferences.sort]);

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

  const onFocusRow = useCallback(
    (id: string) => {
      setFocusId(id);
      bodyRef.current?.focus();
    },
    [setFocusId],
  );
  const rowProps = (host: Host) => ({
    lastRowClickRef,
    details: columns,
    focused: focusId === host.id,
    canReorder: canReorder && !host.source,
    pluginCommands,
    connecting: connecting.has(host.id),
    decorations: decorations.get(host.id),
    onFocusRow,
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
        <IconButton
          size="sm"
          label={t("serverOverview.title")}
          onClick={() => void run({ operation: "serverOverview" })}
        >
          <LayoutDashboard size={15} />
        </IconButton>
        <HostListViewMenu columns={allColumns} />
      </PanelHeader>
      <div className="sidebar__search">
        <HostSearch
          query={query}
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
        {!tree ? (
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
            tree.sources.length === 0 &&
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
              <section className="tree-section tree-section--folder" key={node.group.id}>
                {renderGroup(node, 0, true)}
              </section>
            ))}
            {tree.groups.map((node) => (
              <section className="tree-section tree-section--folder" key={node.group.id}>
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
