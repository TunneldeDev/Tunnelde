import { FolderPlus, Network, X } from "lucide-react";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { HOST_MIME } from "@/components/layout/hosts/HostRow";
import { HostSearch } from "@/components/layout/hosts/HostSearch";
import { GroupRow } from "@/components/layout/hosts/HostGroupRow";
import {
  HostColumnHeader,
  HostColumnMenu,
  type HostColumnControls,
} from "@/components/layout/hosts/HostTable";
import { useHostTreeFilter } from "@/components/layout/hosts/useHostTreeFilter";
import { PanelHeader, useWorkbenchPanel } from "@/components/layout/panels/WorkbenchPanel";
import { IconButton } from "@/components/ui/form/Button";
import { EmptyState } from "@/components/ui/display/Misc";
import type { MenuAction } from "@/components/ui/overlay/Menu";
import type { Group } from "@/lib/api/types";
import {
  builtinHostColumns,
  defaultHostListPreferences,
  hostTableLayout,
  sortHostRows,
  visibleHostColumns,
} from "@/lib/hosts/columns";
import { groupSavedHosts, type HostGroupNode } from "@/lib/hosts/tree";
import { FORWARDING_HOST_SEARCH_FIELDS } from "@/lib/search/definitions";
import { cn } from "@/lib/text/format";
import type { ForwardInfo } from "../model/contract";
import type { ForwardingReadData } from "../data/readModel";
import {
  filterForwardingHosts,
  forwardingHostIndex,
  windowHostFields,
  type ForwardingListHost,
} from "../model/sidebarHosts";
import { indexSidebarForwarding } from "../runtime/sidebarForwardingData";
import { ForwardingHostRow } from "./ForwardingHostRow";
import {
  batchCommands,
  BatchButton,
  BatchTools,
  ForwardingBatchTools,
  ForwardingCreationTools,
  type ForwardingOrganization,
  type SidebarBatch,
} from "./ForwardingSidebarTools";
import "../forwarding-panel.css";

export interface ForwardingPanelViewProps<H extends ForwardingListHost> {
  hosts: readonly H[];
  groups?: readonly Group[];
  activeHostId?: string | null;
  hostsLoading: boolean;
  sessions: ForwardingReadData["sessions"];
  rules: readonly ForwardInfo[];
  /** Already rendered by the owner; never interpret an error as authority. */
  error: string | null;
  onOpenHost: (host: H) => void;
  onMoveHost?: (dragId: string, targetId: string, position: "before" | "after") => void;
  toolbar?: ReactNode;
  hostActions?: (host: H) => MenuAction[];
  organize?: ForwardingOrganization;
  controls?: HostColumnControls;
  batch?: SidebarBatch;
}

const noGroups: readonly Group[] = [];
const defaultPreferences = defaultHostListPreferences();

function groupMembers<H extends ForwardingListHost>(node: HostGroupNode<H>): string[] {
  return [...node.hosts.map(({ id }) => id), ...node.children.flatMap(groupMembers)];
}

function navigate(event: KeyboardEvent<HTMLDivElement>) {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.nativeEvent.isComposing
  )
    return;
  const selector = ".forwarding-panel__host-button, .group-row";
  if (!(event.target instanceof HTMLElement) || !event.target.matches(selector)) return;
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(selector));
  const index = rows.indexOf(event.target);
  if (index === -1) return;
  const target =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? rows.length - 1
        : index + (event.key === "ArrowDown" ? 1 : -1);
  event.preventDefault();
  event.stopPropagation();
  rows[target]?.focus();
}

/** Main and satellite owners supply distinct display data and permitted actions. */
export function ForwardingPanelView<H extends ForwardingListHost>(
  props: ForwardingPanelViewProps<H>,
) {
  const {
    hosts,
    groups = noGroups,
    hostsLoading,
    sessions,
    rules,
    error,
    onOpenHost,
    onMoveHost,
    toolbar,
    organize,
    controls,
    batch,
  } = props;
  const { t } = useTranslation();
  const { query, onQueryChange, searching, isGroupCollapsed, toggle, expand } =
    useHostTreeFilter("forwarding");
  const panel = useRef<HTMLDivElement>(null);
  const floating = useWorkbenchPanel()?.location === "floating";
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (node.clientWidth) setCompact(node.clientWidth < (floating ? 370 : 256));
    };
    measure();
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(node);
    return () => observer.disconnect();
  }, [floating]);

  const preferences = controls?.preferences ?? defaultPreferences;
  const table = preferences.view === "table";
  const allColumns = useMemo(
    () =>
      builtinHostColumns(hosts, groups, {
        name: t("host.name"),
        address: t("host.address"),
        protocol: t("host.protocol"),
        user: t("host.username"),
        port: t("host.port"),
        group: t("host.group"),
      }).map((column) => (column.key === "name" ? { ...column, minWidth: 196 } : column)),
    [hosts, groups, t],
  );
  const columns = useMemo(
    () => visibleHostColumns(allColumns, preferences),
    [allColumns, preferences],
  );
  const layout = table ? hostTableLayout(columns, preferences.widths) : null;
  const fields = organize ? FORWARDING_HOST_SEARCH_FIELDS : windowHostFields;
  const status = useMemo(
    () => batch?.statusByHostId ?? indexSidebarForwarding(hosts, rules, sessions).statusByHostId,
    [hosts, rules, sessions, batch?.statusByHostId],
  );
  const index = useMemo(
    () => forwardingHostIndex(groups, rules, batch?.proxiesByHost),
    [groups, rules, batch?.proxiesByHost],
  );
  const visible = useMemo(
    () =>
      sortHostRows(
        filterForwardingHosts(hosts, index, status, query, fields),
        allColumns,
        preferences.sort,
      ),
    [hosts, index, status, query, fields, allColumns, preferences.sort],
  );
  const tree = useMemo(
    () => groupSavedHosts(groups, visible, searching),
    [groups, visible, searching],
  );
  const canReorder = !!onMoveHost && !searching && !table && !preferences.sort;
  const row = (host: H, depth = 0) => (
    <ForwardingHostRow
      key={host.id}
      host={host}
      active={props.activeHostId === host.id}
      status={status.get(host.id)}
      columns={columns}
      table={table}
      depth={depth}
      groups={groups}
      groupPaths={index.groupPaths}
      organize={organize}
      batch={batch}
      hostActions={props.hostActions}
      onOpenHost={onOpenHost}
      onMoveHost={canReorder ? onMoveHost : undefined}
    />
  );
  const newGroup = (parentId?: string) =>
    organize?.newGroup(parentId, () => {
      if (table) void controls?.run({ operation: "view", view: "tree" });
      if (searching) onQueryChange("");
      if (parentId) expand(parentId);
    });
  const groupRow = (node: HostGroupNode<H>, depth = 0): ReactNode => {
    const { group, count, hosts: members, children } = node;
    const collapsed = isGroupCollapsed(group.id);
    const commands = batchCommands(batch, groupMembers(node), t, group.name);
    return (
      <div key={group.id} role="group">
        <GroupRow
          group={group}
          count={count}
          depth={depth}
          collapsed={collapsed}
          onToggle={() => toggle(group.id)}
          readOnly={!organize}
          onNewHost={() => organize?.newHost(group.id)}
          onRename={() => organize?.renameGroup(group)}
          onDelete={() => organize?.deleteGroup(group)}
          canReorder={canReorder && !!organize}
          onDropHost={(id) => organize?.moveToGroup(id, group.id)}
          onDropGroup={(id, position) => organize?.moveGroup(id, group.id, position)}
          extraActions={[
            {
              label: t("forward.newSubgroup"),
              icon: <FolderPlus size={13} />,
              onSelect: () => newGroup(group.id),
            },
            ...commands,
          ]}
          menuLabel={`${t("common.more")} · ${group.name}`}
          tools={<BatchButton action={commands[0]} />}
        />
        {!collapsed && (
          <div
            className="host-tree__children"
            style={{ "--host-tree-depth": depth } as CSSProperties}
          >
            {members.map((host) => row(host, depth + 1))}
            {children.map((child) => groupRow(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };
  const section = (members: H[], favorite: boolean) => {
    if (!members.length && (searching || (!hosts.length && !groups.length) || !organize))
      return null;
    const drop = (event: DragEvent<HTMLElement>) => {
      if (!canReorder || !organize || !event.dataTransfer.types.includes(HOST_MIME)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      if (event.type === "drop") {
        const id = event.dataTransfer.getData(HOST_MIME);
        const host = hosts.find((item) => item.id === id);
        if (host) organize.moveToGroup(host.id, favorite ? (host.groupId ?? null) : null, favorite);
      }
    };
    const name = t(favorite ? "sidebar.favorites" : "sidebar.ungrouped");
    const commands = batchCommands(
      batch,
      members.map((host) => host.id),
      t,
      name,
    );
    return (
      <section
        className="tree-section"
        role="group"
        aria-label={name}
        onDragOver={drop}
        onDrop={drop}
      >
        <h2 className="tree-section__title">
          {name}
          <BatchTools actions={commands} name={name} />
        </h2>
        {members.map((host) => row(host))}
      </section>
    );
  };
  return (
    <div className="sidebar forwarding-panel" ref={panel}>
      <PanelHeader view="forwarding">
        {toolbar}
        {organize && (
          <ForwardingCreationTools organize={{ ...organize, newGroup }} compact={compact} />
        )}
        {batch && (
          <ForwardingBatchTools
            batch={batch}
            ids={visible.map((host) => host.id)}
            searching={searching}
          />
        )}
        {controls && <HostColumnMenu columns={allColumns} {...controls} />}
      </PanelHeader>
      <div className="sidebar__search">
        <HostSearch
          query={query}
          onChange={onQueryChange}
          fields={fields}
          placeholder={organize ? undefined : t("sidebar.search")}
          hint={organize ? t("forward.searchHint") : t("sidebar.search")}
        />
      </div>
      {error && (
        <p className="forwarding-panel__error" role="alert">
          {error}
        </p>
      )}
      {batch && batch.failures.length > 0 && (
        <div className="forwarding-panel__error" role="alert">
          <IconButton size="sm" label={t("common.close")} onClick={batch.dismissFailures}>
            <X size={14} />
          </IconButton>
          {batch.failures.map((failure, i) => (
            <p key={i}>
              {[
                hosts.find((host) => host.id === failure.hostId)?.name,
                failure.ruleName,
                failure.message,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ))}
        </div>
      )}
      <div
        className={cn("sidebar__body", table && "host-table")}
        onKeyDown={navigate}
        role={table ? "treegrid" : "group"}
        aria-colcount={table ? columns.length : undefined}
        aria-rowcount={table ? visible.length + 1 : undefined}
        aria-label={t("forward.panelTitle")}
        style={
          layout
            ? ({
                "--host-columns": layout.columns,
                "--host-table-width": `${layout.minimum}px`,
              } as CSSProperties)
            : undefined
        }
      >
        {table && controls ? (
          <>
            <HostColumnHeader
              scope="forwarding"
              columns={columns}
              allColumns={allColumns}
              {...controls}
            />
            {visible.map((host) => row(host))}
          </>
        ) : (
          <>
            {section(tree.favorites, true)}
            {tree.groups.map((node) => (
              <section className="tree-section tree-section--folder" key={node.group.id}>
                {groupRow(node)}
              </section>
            ))}
            {section(tree.ungrouped, false)}
          </>
        )}
        {!hosts.length && hostsLoading ? (
          <p className="forwarding-panel__loading" role="status">
            {t("common.loading")}
          </p>
        ) : !hosts.length && (!groups.length || table) ? (
          <EmptyState
            icon={<Network size={22} aria-hidden="true" />}
            title={t("forward.noImportedHosts")}
            body={t("forward.noHostsHint")}
          />
        ) : !visible.length && searching ? (
          <p className="sidebar__note">{t("sidebar.noResults")}</p>
        ) : null}
      </div>
    </div>
  );
}
