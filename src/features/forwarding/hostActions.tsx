import { Pencil, Trash2 } from "lucide-react";
import i18n from "@/i18n/i18n";
import type { Host } from "@/lib/api/types";
import type { MenuAction } from "@/components/ui/overlay/Menu";
import { useDialogs } from "@/store/ui/dialogs";
import { useWorkspace } from "@/store/workspace";
import { openHostEditor } from "@/store/workspace/hostEditor";
import { useForwardingHosts } from "./data/hosts";
import { forgetForwardingHostSource } from "./data/sources";

export function forwardingHostActions(host: Host): MenuAction[] {
  return [
    {
      label: i18n.t("common.edit"),
      icon: <Pencil size={13} />,
      onSelect: () => {
        const current = useForwardingHosts.getState().hosts.find((item) => item.id === host.id);
        if (current) openHostEditor(current, undefined, undefined, "forwarding");
      },
    },
    {
      label: i18n.t("common.delete"),
      icon: <Trash2 size={13} />,
      danger: true,
      separatorBefore: true,
      onSelect: () =>
        useDialogs.getState().confirm({
          title: i18n.t("host.deleteTitle"),
          body: i18n.t("host.deleteBody", { name: host.name }),
          confirmLabel: i18n.t("common.delete"),
          danger: true,
          onConfirm: async () => {
            if (!(await useForwardingHosts.getState().deleteHost(host.id))) return;
            forgetForwardingHostSource(host.id);
            useWorkspace.getState().close(`forwarding-host:${host.id}`);
            useWorkspace.getState().removeHost(host.id);
          },
        }),
    },
  ];
}
