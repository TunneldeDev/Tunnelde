import type { TFunction } from "i18next";
import { ChevronDown, FileInput, FolderPlus, LoaderCircle, Play, Plus, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/form/Button";
import { Menu, type MenuAction } from "@/components/ui/overlay/Menu";
import type { Group } from "@/lib/api/types";
import type { useSidebarForwarding } from "../runtime/useSidebarForwarding";

export interface ForwardingOrganization {
  newHost: (groupId?: string) => void;
  importHosts: () => void;
  newGroup: (parentId?: string, onCreated?: () => void) => void;
  renameGroup: (group: Group) => void;
  deleteGroup: (group: Group) => void;
  moveGroup: (id: string, targetId: string, position: "before" | "after") => void;
  moveToGroup: (id: string, groupId: string | null, favorite?: boolean) => void;
  toggleFavorite: (id: string) => void;
}

export type SidebarBatch = Pick<
  ReturnType<typeof useSidebarForwarding>,
  | "start"
  | "stop"
  | "busy"
  | "statusByHostId"
  | "failures"
  | "runProxies"
  | "proxiesByHost"
  | "dismissFailures"
>;

export function ForwardingCreationTools({
  organize,
  compact,
}: {
  organize: ForwardingOrganization;
  compact: boolean;
}) {
  const { t } = useTranslation();
  const items = [
    { label: t("sidebar.newHost"), icon: <Plus size={15} />, onSelect: () => organize.newHost() },
    {
      label: t("forward.importSshHost"),
      icon: <FileInput size={15} />,
      onSelect: organize.importHosts,
    },
    {
      label: t("sidebar.newGroup"),
      icon: <FolderPlus size={15} />,
      onSelect: () => organize.newGroup(),
    },
  ];
  if (compact)
    return (
      <span data-tour="import-forward" className="forwarding-panel__add">
        <Menu label={t("hostTransfer.addMenu")} trigger={<Plus size={15} />} items={items} />
      </span>
    );
  return items.map((item, index) => (
    <IconButton
      key={item.label}
      size="sm"
      label={item.label}
      data-tour={index === 1 ? "import-forward" : undefined}
      onClick={item.onSelect}
    >
      {item.icon}
    </IconButton>
  ));
}

export function batchCommands(
  batch: SidebarBatch | undefined,
  ids: readonly string[],
  t: TFunction,
  name: string,
) {
  if (!batch) return [];
  let startable = false;
  let stoppable = false;
  let proxyStart = false;
  let proxyStop = false;
  for (const id of ids) {
    const status = batch.statusByHostId.get(id);
    if (status?.startableCount) startable = true;
    if (status?.stoppableCount) stoppable = true;
    if (status?.proxyStoppedCount) proxyStart = true;
    if (status?.proxyRunningCount) proxyStop = true;
    if (startable && stoppable && proxyStart && proxyStop) break;
  }
  const result: (MenuAction & { rowLabel: string })[] = [];
  const add = (label: string, rowLabel: string, start: boolean, onSelect: () => void) => {
    result.push({
      label,
      rowLabel,
      icon: start ? <Play size={14} /> : <Square size={13} />,
      disabled: batch.busy,
      onSelect,
    });
  };
  if (startable)
    add(t("forward.startHosts", { name }), t("forward.startPorts"), true, () => batch.start(ids));
  if (stoppable)
    add(t("forward.stopHosts", { name }), t("forward.stopPorts"), false, () => batch.stop(ids));
  if (proxyStart)
    add(t("proxy.start") + " · " + name, t("forward.startProxies"), true, () =>
      batch.runProxies(ids, "start"),
    );
  if (proxyStop)
    add(t("proxy.stop") + " · " + name, t("forward.stopProxies"), false, () =>
      batch.runProxies(ids, "stop"),
    );
  return result;
}

export function BatchButton({ action }: { action?: MenuAction }) {
  if (!action) return null;
  return (
    <IconButton
      size="sm"
      className="forwarding-panel__run"
      disabled={action.disabled}
      label={action.label}
      onClick={(event) => {
        event.stopPropagation();
        action.onSelect();
      }}
    >
      {action.icon}
    </IconButton>
  );
}

export function BatchTools({ actions, name }: { actions: MenuAction[]; name: string }) {
  const { t } = useTranslation();
  if (!actions.length) return null;
  if (actions.length === 1) {
    return actions.map((action) => <BatchButton key={action.label} action={action} />);
  }
  return (
    <span className="forwarding-panel__batch">
      <BatchButton action={actions[0]} />
      <Menu
        label={t("common.more") + " · " + name}
        trigger={<ChevronDown size={13} />}
        items={actions.slice(1)}
      />
    </span>
  );
}

export function ForwardingBatchTools({
  batch,
  ids,
  searching,
}: {
  batch: SidebarBatch;
  ids: readonly string[];
  searching: boolean;
}) {
  const { t } = useTranslation();
  const scope = t(searching ? "forward.filteredHosts" : "forward.allHosts");
  const actions = batchCommands(batch, ids, t, scope);
  if (batch.busy)
    return (
      <IconButton size="sm" disabled label={t("common.loading")}>
        <LoaderCircle size={14} className="host-row__connecting" />
      </IconButton>
    );
  if (!actions.length)
    return (
      <IconButton size="sm" disabled label={t("forward.noStartableRules")}>
        <Play size={15} />
      </IconButton>
    );
  return <BatchTools actions={actions} name={scope} />;
}
