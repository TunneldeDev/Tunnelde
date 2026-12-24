import { Menu } from "@/components/ui/overlay/Menu";
import { ForwardingSection } from "@/features/forwarding/ForwardingSection";
import { HostFieldsSection } from "./HostFieldsSection";
import { HostDetailsSections } from "./HostDetailsSections";
import {
  Activity,
  List,
  Copy,
  FolderTree,
  Pencil,
  PlugZap,
  Settings2,
  Star,
  Trash2,
} from "lucide-react";
import { usePanelLeaseAction } from "@/lib/panels/state/interaction";
import { executeHostPanelCommand } from "./panel/execute";
import { notifyError } from "@/lib/api/errors";
import type { ReactNode } from "react";
import { useHostPanel } from "./panel/context";
import type { HostDetailOperation } from "./detail/protocol";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "@/components/ui/form/Button";
import { EmptyState, StatusDot } from "@/components/ui/display/Misc";
import { formatDateTime, formatRelative, hostSubtitle } from "@/lib/text/format";
import { AUTH_LABELS } from "@/lib/prefs/labels";
import type { Host } from "@/lib/api/types";

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="detail">
      <dt className="detail__label">{label}</dt>
      <dd className="detail__value">{value}</dd>
    </div>
  );
}

export interface HostPageServices {
  connect(): void;
  sftp(): void;
  monitor(): void;
  processes(): void;
  favorite(): void;
  edit(): void;
  editRoute(): void;
  editRdpSettings(): void;
  remove(): void;
  duplicate(): void;
}
/** Shared production page: display data and explicitly supplied effects only. */
export function HostPageView({
  host,
  groupName,
  services,
  children,
}: {
  host: Host | null;
  groupName?: string;
  services: HostPageServices;
  children?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? "en-US";
  if (!host)
    return (
      <div className="page">
        <EmptyState
          icon={<StatusDot tone="warn" />}
          title={t("host.emptyTitle")}
          body={t("host.emptyBody")}
        />
      </div>
    );
  const protocol = host.protocol ?? "ssh";
  return (
    <div className="page host-page">
      <header className="host-head">
        <div className="host-head__identity">
          <span
            className="host-head__dot"
            style={host.color ? { background: host.color } : undefined}
          />
          <div className="host-head__text">
            <div className="host-name-row">
              <h1 className="host-head__title">{host.name}</h1>
              {!host.source && (
                <IconButton
                  label={host.favorite ? t("menu.unfavorite") : t("menu.favorite")}
                  active={host.favorite}
                  size="sm"
                  onClick={services.favorite}
                >
                  <Star size={15} fill={host.favorite ? "currentColor" : "none"} />
                </IconButton>
              )}
            </div>
            <p className="host-head__meta">
              {protocol.toUpperCase()} ·{" "}
              {host.protocol === "serial"
                ? host.host
                : hostSubtitle(host.username, host.host, host.port)}
            </p>
          </div>
        </div>
        <div className="host-head__actions">
          <Button
            variant="primary"
            size="sm"
            leading={<PlugZap size={13} />}
            data-replace-preview
            onClick={services.connect}
          >
            {t("terminal.connect")}
          </Button>
          {protocol === "ssh" && (
            <Button
              variant="secondary"
              size="sm"
              leading={<FolderTree size={13} />}
              onClick={services.sftp}
            >
              {t("sftp.title")}
            </Button>
          )}
          {host.source ? (
            <Button
              variant="secondary"
              size="sm"
              leading={<Copy size={13} />}
              onClick={services.duplicate}
            >
              {t("hostSources.saveCopy")}
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              leading={<Pencil size={13} />}
              data-replace-preview
              onClick={services.edit}
            >
              {t("common.edit")}
            </Button>
          )}
          {(protocol === "ssh" || !host.source) && (
            <Menu
              label={t("common.more")}
              items={[
                ...(protocol === "ssh"
                  ? [
                      {
                        label: t("monitor.open"),
                        icon: <Activity size={14} />,
                        onSelect: services.monitor,
                      },
                      {
                        label: t("processes.title"),
                        icon: <List size={14} />,
                        onSelect: services.processes,
                      },
                    ]
                  : []),
                ...(!host.source
                  ? [
                      {
                        label: t("common.duplicate"),
                        icon: <Copy size={14} />,
                        separatorBefore: protocol === "ssh",
                        onSelect: services.duplicate,
                      },
                      {
                        label: t("common.delete"),
                        icon: <Trash2 size={14} />,
                        danger: true,
                        onSelect: services.remove,
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </div>
      </header>
      <section className="card host-summary" aria-label={t("host.details")}>
        <dl className="detail-grid">
          {(host.protocol ?? "ssh") === "serial" && host.baudRate ? (
            <Detail label={t("host.serialBaud")} value={String(host.baudRate)} />
          ) : null}
          {(host.protocol ?? "ssh") === "ssh" && (
            <Detail label={t("host.authMethod")} value={t(AUTH_LABELS[host.authMethod])} />
          )}
          <Detail label={t("host.group")} value={groupName ?? t("common.none")} />
          {protocol === "ssh" && host.authMethod === "key" ? (
            <Detail label={t("host.keyPath")} value={host.keyPath ?? "—"} />
          ) : null}
          <Detail
            label={t("host.lastUsed")}
            value={host.lastUsedAt ? formatRelative(host.lastUsedAt, locale) : t("common.never")}
          />
          {!host.source && (
            <Detail label={t("host.created")} value={formatDateTime(host.createdAt, locale)} />
          )}
          {host.source && (
            <Detail
              label={t("hostSources.source")}
              value={`${host.source.pluginName} · ${host.source.label}`}
            />
          )}
        </dl>

        {host.tags.length > 0 ? (
          <div className="tag-row">
            {host.tags.map((tag) => (
              <span key={tag} className="td-tag">
                {tag}
              </span>
            ))}
          </div>
        ) : null}

        {host.note ? <p className="host-note">{host.note}</p> : null}
        {!host.source && (protocol === "rdp" || protocol === "ssh") && (
          <div className="host-settings-link">
            <Button
              variant="ghost"
              size="sm"
              leading={<Settings2 size={14} />}
              data-replace-preview
              onClick={protocol === "rdp" ? services.editRdpSettings : services.editRoute}
            >
              {t(protocol === "rdp" ? "rdp.advancedSettings" : "network.route")}
            </Button>
          </div>
        )}
      </section>

      {children}
    </div>
  );
}

/** Main-only composition retains plugin renderers and singleton dialogs. */
export function HostPage({ hostId }: { hostId: string | null }) {
  const data = useHostPanel();
  const host = data.data.hosts.find((item) => item.id === hostId) ?? null;
  const action = usePanelLeaseAction();
  const run = (operation: HostDetailOperation) => {
    if (!host) return;
    const command = { operation, host: data.hostTarget(host.id) };
    void (action({ kind: "hostDetail", command }) ?? executeHostPanelCommand(command)).catch(
      (error) => notifyError(error, { domain: "hosts.detail", operation }),
    );
  };
  return (
    <HostPageView
      host={host}
      groupName={data.data.groups.find((group) => group.id === host?.groupId)?.name}
      services={{
        connect: () => run("connect"),
        sftp: () => run("sftp"),
        monitor: () => run("monitor"),
        processes: () => run("processes"),
        favorite: () => run("favorite"),
        edit: () => run("edit"),
        editRoute: () => run("editRoute"),
        editRdpSettings: () => run("editRdpSettings"),
        remove: () => run("delete"),
        duplicate: () => run("duplicate"),
      }}
    >
      {host && (
        <>
          {(host.protocol ?? "ssh") === "ssh" && <ForwardingSection key={host.id} host={host} />}
          {!host.source && <HostFieldsSection key={`fields:${host.id}`} hostId={host.id} />}
          {!host.source && <HostDetailsSections key={`details:${host.id}`} hostId={host.id} />}
        </>
      )}
    </HostPageView>
  );
}
