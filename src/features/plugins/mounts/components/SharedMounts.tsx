import { Field } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import type { Host } from "@/lib/api/types";
import { useDialogs } from "@/store/ui/dialogs";
import { useHosts } from "@/store/hosts/hosts";
import { usePlugins } from "@/store/plugins";
import { usePluginSecurity } from "@/store/plugins/pluginSecurity";
import "@/features/plugins/mounts/sharedMounts.css";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { SharedMountPanel } from "./SharedMountPanel";

type Call = <T>(method: string, params?: object) => Promise<T>;

interface Surface {
  pluginId: string;
  viewId: string;
  contributionId?: string;
  hostId?: string;
  visible?: boolean;
  services?: SharedMountServices;
}
export interface SharedMountServices {
  runtimeId: string;
  restricted: boolean;
  permissions: readonly string[];
  hosts: Host[];
  call: Call;
  confirm(options: {
    title: string;
    body: string;
    confirmLabel: string;
    danger?: boolean;
  }): Promise<boolean>;
}
export function SharedMounts({
  pluginId,
  viewId,
  contributionId,
  hostId,
  visible = true,
  services,
}: Surface) {
  const { t } = useTranslation();
  const storeRuntimeId = usePlugins(
    (s) => s.items.find((p) => p.id === pluginId && p.status === "running")?.runtimeId,
  );
  const storeRestricted = usePluginSecurity((s) => s.state.restricted);
  const storePermissions = usePluginSecurity((s) => s.state.grants[pluginId]);
  const storeHosts = useHosts((s) => s.hosts);
  const runtimeId = services?.runtimeId ?? storeRuntimeId;
  const restricted = services?.restricted ?? storeRestricted;
  const permissions = services?.permissions ?? storePermissions;
  const hosts = services?.hosts ?? storeHosts;
  const saved = hosts.filter((h) => !h.source);
  const [selected, select] = useState("");
  const current = hostId ?? (saved.some((h) => h.id === selected) ? selected : saved[0]?.id);
  const call: Call = useCallback(
    (method, params = {}) =>
      services
        ? services.call(method, params)
        : invoke("plugin_shared_mounts_action", {
            surface: { pluginId, runtimeId, viewId, contributionId },
            method,
            params,
          }),
    [pluginId, runtimeId, viewId, contributionId, services],
  );
  const confirmAction = useCallback(
    (
      options: { title: string; body: string; confirmLabel: string; danger?: boolean },
      action: () => void,
    ) => {
      if (services) {
        void services.confirm(options).then((accepted) => {
          if (accepted) action();
        });
        return;
      }
      useDialogs.getState().confirm({ ...options, onConfirm: action });
    },
    [services],
  );
  if (
    restricted ||
    !runtimeId ||
    !["hosts.read", "mounts.read", ...(contributionId ? ["mounts.hostDetails"] : [])].every((p) =>
      permissions?.includes(p),
    )
  ) {
    return <p role="status">{t("mounts.shared.unavailable")}</p>;
  }
  return (
    <div className="shared-mounts">
      {!hostId && saved.length > 0 && (
        <Field label={t("mounts.shared.host")}>
          <Select
            value={current ?? ""}
            label={t("mounts.shared.host")}
            options={saved.map((h) => ({ value: h.id, label: h.name }))}
            onChange={select}
          />
        </Field>
      )}
      {current ? (
        <SharedMountPanel
          key={`${runtimeId}:${current}`}
          hostId={current}
          call={call}
          confirm={confirmAction}
          visible={visible}
          write={permissions?.includes("mounts.write") ?? false}
        />
      ) : (
        <p role="status">{t("mounts.shared.noHosts")}</p>
      )}
    </div>
  );
}
