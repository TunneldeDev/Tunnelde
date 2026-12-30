import { Button, IconButton } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { HelpHint } from "@/components/ui/form/HelpHint";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import { Select } from "@/components/ui/form/Select";
import { Switch, SwitchRow } from "@/components/ui/form/Switch";
import { Menu } from "@/components/ui/overlay/Menu";
import { Play, Plus, RefreshCw, Square, X } from "lucide-react";
import { proxyApi } from "../data/proxy";
import type { ProxyGroupInput, ProxyMissPolicy, ProxyRoute } from "../model/proxy";
import { formatMatchPorts } from "../model/proxy";

const listeners = [
  {
    kind: "mixed",
    port: "mixedPort",
    enabled: "mixedEnabled",
    endpoint: "mixedEndpoint",
    defaultPort: 7890,
  },
  {
    kind: "socks",
    port: "listenPort",
    enabled: "socksEnabled",
    endpoint: "socksEndpoint",
    defaultPort: 7898,
  },
  {
    kind: "http",
    port: "httpPort",
    enabled: "httpEnabled",
    endpoint: "httpEndpoint",
    defaultPort: 7899,
  },
] as const;

const formatEndpoint = (host: string, port: number) =>
  `${host.includes(":") ? `[${host}]` : host}:${port}`;

const emptyGroup = (hostId: string): ProxyGroupInput => ({
  id: "",
  hostId,
  name: "",
  listenHost: "127.0.0.1",
  listenPort: 7898,
  socksEnabled: false,
  httpPort: 7899,
  httpEnabled: false,
  mixedPort: 7890,
  mixedEnabled: true,
  authMode: "none",
  authUsername: "",
  authPassword: null,
  missPolicy: "direct",
  autoStart: false,
  autoRetry: false,
});
export type RouteDraft = Omit<ProxyRoute, "revision" | "matchPort" | "matchPorts"> & {
  revision?: string;
  matchPortInput: string;
};

const editRoute = ({ matchPort, matchPorts, ...route }: ProxyRoute): RouteDraft => ({
  ...route,
  matchPortInput: formatMatchPorts({ matchPort, matchPorts }),
});

const emptyRoute = (groupId: string): RouteDraft => ({
  id: "",
  groupId,
  name: "",
  mode: "group",
  matchHost: "",
  matchPortInput: "",
  targetHost: "",
  targetPort: null,
  bindHost: null,
  bindPort: null,
});

/** Compact proxy panel. Advanced details stay behind disclosure/tooltips so
 * host pages remain scannable at the same density as forwarding rules. */
export function ProxySection(props: {
  hostId: string;
  hostName: string;
  embedded?: boolean;
  onChanged?: () => void;
}) {
  const model = useProxySection(props);
  if (!model) return null;
  const {
    hostId,
    hostName,
    embedded,
    t,
    formId,
    groups,
    routes,
    runtime,
    connections,
    busy,
    error,
    groupDraft,
    setGroupDraft,
    routeDraft,
    setRouteDraft,
    formError,
    setFormError,
    load,
    run,
    saveGroup,
    requestRemoveGroup,
    requestRemoveRoute,
  } = model;

  return (
    <section className={`forwarding proxy-section ${embedded ? "" : "card"}`} aria-busy={busy}>
      <header className="forwarding__head">
        <div>
          <h2 className="card__title">{t("proxy.title")}</h2>
          <p className="forwarding__subtitle">{hostName}</p>
        </div>
        {groupDraft || routeDraft ? null : (
          <div className="forwarding__tools">
            <Button
              data-tour="add-proxy"
              size="sm"
              variant="secondary"
              leading={<Plus size={14} />}
              disabled={busy}
              onClick={() => setGroupDraft({ ...emptyGroup(hostId), name: t("proxy.defaultName") })}
            >
              {t("proxy.addGroup")}
            </Button>
            <HelpHint label={t("proxy.title")}>{t("proxy.intro")}</HelpHint>
            <IconButton label={t("proxy.refresh")} disabled={busy} onClick={() => void load()}>
              <RefreshCw size={14} />
            </IconButton>
          </div>
        )}
      </header>
      {error ? (
        <p role="alert" className="td-field__error">
          {error}
        </p>
      ) : null}
      <div className="forward-groups proxy-groups">
        {groups.length === 0 && !groupDraft ? (
          <p className="forwarding__empty">{t("proxy.empty")}</p>
        ) : null}
        {groups.map((group) => {
          const live = runtime.find((item) => item.groupId === group.id);
          const endpoints = listeners.flatMap(({ kind, port, enabled, endpoint }) => {
            const address =
              live?.[endpoint] ??
              (!live && group[enabled] ? formatEndpoint(group.listenHost, group[port]) : null);
            return address ? [{ kind, address }] : [];
          });
          const ownRoutes = routes[group.id] ?? [];
          const ownConnections = connections.filter((item) => item.groupId === group.id);
          return (
            <section className="forward-group proxy-group" key={group.id} aria-label={group.name}>
              <header className="forward-group__head">
                <div className="proxy-group__identity">
                  <h3 className="forward-group__title">{group.name}</h3>
                  <div className="proxy-group__endpoints">
                    {endpoints.map(({ kind, address }) => (
                      <span key={kind}>
                        {t(`proxy.protocol.${kind}`)} <code>{address}</code>
                      </span>
                    ))}
                  </div>
                </div>
                <div className="forwarding__tools">
                  <span className={`proxy-group__status ${live ? "is-running" : ""}`} role="status">
                    {t(live ? "proxy.running" : "proxy.stopped")}
                  </span>
                  <div className="proxy-group__actions">
                    <IconButton
                      size="sm"
                      label={t(live ? "proxy.stop" : "proxy.start")}
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          live
                            ? proxyApi.stop(group.id, group.revision, live.sessionId)
                            : proxyApi.start(group.id, group.revision),
                        )
                      }
                    >
                      {live ? <Square size={14} /> : <Play size={14} />}
                    </IconButton>
                    <Menu
                      label={t("common.more")}
                      disabled={busy}
                      items={[
                        {
                          label: t("common.edit"),
                          disabled: !!live,
                          description: live ? t("proxy.stopBeforeEdit") : undefined,
                          onSelect: () =>
                            setGroupDraft({
                              id: group.id,
                              hostId: group.hostId,
                              name: group.name,
                              listenHost: group.listenHost,
                              listenPort: group.listenPort,
                              socksEnabled: group.socksEnabled,
                              httpPort: group.httpPort,
                              httpEnabled: group.httpEnabled,
                              mixedPort: group.mixedPort,
                              mixedEnabled: group.mixedEnabled,
                              authMode: group.authMode,
                              authUsername: group.authUsername,
                              authPassword: null,
                              missPolicy: group.missPolicy,
                              autoStart: group.autoStart,
                              autoRetry: group.autoRetry,
                            }),
                        },
                        {
                          label: t("common.delete"),
                          danger: true,
                          disabled: !!live || ownRoutes.length > 0,
                          description: ownRoutes.length > 0 ? t("proxy.groupNotEmpty") : undefined,
                          onSelect: () => requestRemoveGroup(group),
                        },
                      ]}
                    />
                  </div>
                </div>
              </header>
              {live?.exposureWarning ? (
                <p className="proxy-group__warning">{t("proxy.exposure")}</p>
              ) : null}
              <div className="proxy-group__meta">
                <span>{t(`proxy.miss.${group.missPolicy}`)}</span>
                <span>{t("proxy.routeCount", { count: ownRoutes.length })}</span>
                {group.autoStart ? <span>{t("proxy.autoStart")}</span> : null}
              </div>
              <ul className="forward-rules proxy-routes" aria-label={t("proxy.title")}>
                {ownRoutes.map((route) => {
                  const ports = formatMatchPorts(route);
                  return (
                    <li key={route.id} className="forward-rule proxy-route">
                      <div className="forward-rule__head">
                        <div className="proxy-route__identity">
                          <strong>{route.name || route.matchHost}</strong>
                          <code>
                            {route.matchHost}:{ports.includes(",") ? `[${ports}]` : ports || "*"} →{" "}
                            {route.targetHost}
                            {route.targetPort == null
                              ? ` (${t("proxy.keepRequestedPort")})`
                              : `:${route.targetPort}`}
                          </code>
                        </div>
                        <div className="forward-rule__controls">
                          <span className="proxy-route__mode">{t(`proxy.mode.${route.mode}`)}</span>
                          <Menu
                            label={t("proxy.routeActions", { name: route.name || route.matchHost })}
                            disabled={busy}
                            items={[
                              {
                                label: t("common.edit"),
                                disabled: !!live,
                                description: live ? t("proxy.stopBeforeEdit") : undefined,
                                onSelect: () => setRouteDraft(editRoute(route)),
                              },
                              {
                                label: t("common.delete"),
                                danger: true,
                                disabled: !!live,
                                description: live ? t("proxy.stopBeforeEdit") : undefined,
                                onSelect: () => requestRemoveRoute(route),
                              },
                            ]}
                          />
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <Button
                size="sm"
                variant="ghost"
                leading={<Plus size={13} />}
                disabled={busy || !!live}
                onClick={() => setRouteDraft(emptyRoute(group.id))}
              >
                {t("proxy.addRoute")}
              </Button>
              {ownConnections.length ? (
                <details className="proxy-connections">
                  <summary>{t("proxy.connections", { count: ownConnections.length })}</summary>
                  <ul>
                    {ownConnections.map((connection) => (
                      <li key={connection.id}>
                        <code>
                          {connection.source} → {connection.target}
                        </code>
                        <span>
                          ↑{connection.bytesUp} ↓{connection.bytesDown}
                        </span>
                        <IconButton
                          size="sm"
                          label={t("proxy.closeConnection")}
                          onClick={() => void run(() => proxyApi.closeConnection(connection.id))}
                        >
                          <X size={12} />
                        </IconButton>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </section>
          );
        })}
      </div>
      {groupDraft ? (
        <form
          className="proxy-editor proxy-editor--group"
          onSubmit={(event) => {
            event.preventDefault();
            saveGroup();
          }}
        >
          <h4>{t(groupDraft.id ? "proxy.editGroup" : "proxy.addGroup")}</h4>
          <div className="proxy-editor__grid">
            <Field label={t("proxy.name")} htmlFor={`${formId}-name`}>
              <Input
                id={`${formId}-name`}
                value={groupDraft.name}
                onChange={(event) => setGroupDraft({ ...groupDraft, name: event.target.value })}
              />
            </Field>
          </div>
          <fieldset className="proxy-editor__group">
            <legend>{t("proxy.listener")}</legend>
            <Field
              label={t("proxy.listenAddress")}
              htmlFor={`${formId}-listen`}
              hint={t("proxy.listenHint")}
              hintPresentation="tooltip"
            >
              <Input
                id={`${formId}-listen`}
                value={groupDraft.listenHost}
                onChange={(event) =>
                  setGroupDraft({ ...groupDraft, listenHost: event.target.value })
                }
              />
            </Field>
            <fieldset className="proxy-ports">
              <legend>{t("proxy.portSettings")}</legend>
              {listeners.map(({ kind, port, enabled, defaultPort }) => {
                const label = t(`proxy.protocol.${kind}`);
                const portId = `${formId}-${kind}-port`;
                return (
                  <div className="proxy-ports__row" key={kind}>
                    <label htmlFor={portId}>{t("proxy.protocolPort", { protocol: label })}</label>
                    <Input
                      id={portId}
                      type="number"
                      min={1}
                      max={65535}
                      required={groupDraft[enabled]}
                      disabled={!groupDraft[enabled]}
                      value={groupDraft[port] || ""}
                      onChange={(event) =>
                        setGroupDraft({ ...groupDraft, [port]: Number(event.target.value) })
                      }
                    />
                    <Switch
                      label={t("proxy.enablePort", { protocol: label })}
                      checked={groupDraft[enabled]}
                      onChange={(checked) =>
                        setGroupDraft({
                          ...groupDraft,
                          [enabled]: checked,
                          [port]:
                            groupDraft[port] >= 1 && groupDraft[port] <= 65535
                              ? groupDraft[port]
                              : defaultPort,
                        })
                      }
                    />
                  </div>
                );
              })}
            </fieldset>
            <Field label={t("proxy.auth")} htmlFor={`${formId}-auth`}>
              <Select
                id={`${formId}-auth`}
                label={t("proxy.auth")}
                value={groupDraft.authMode}
                options={[
                  { value: "none", label: t("proxy.authNone") },
                  { value: "password", label: t("proxy.authPassword") },
                ]}
                onChange={(value) =>
                  setGroupDraft({ ...groupDraft, authMode: value as ProxyGroupInput["authMode"] })
                }
              />
            </Field>
            <Field label={t("proxy.miss")} htmlFor={`${formId}-miss`}>
              <Select
                id={`${formId}-miss`}
                label={t("proxy.miss")}
                value={groupDraft.missPolicy}
                options={(["direct", "remote", "reject"] as ProxyMissPolicy[]).map((value) => ({
                  value,
                  label: t(`proxy.miss.${value}`),
                }))}
                onChange={(value) =>
                  setGroupDraft({ ...groupDraft, missPolicy: value as ProxyMissPolicy })
                }
              />
            </Field>
            {groupDraft.authMode === "password" ? (
              <>
                <Field label={t("proxy.username")} htmlFor={`${formId}-user`}>
                  <Input
                    id={`${formId}-user`}
                    autoComplete="off"
                    value={groupDraft.authUsername}
                    onChange={(event) =>
                      setGroupDraft({ ...groupDraft, authUsername: event.target.value })
                    }
                  />
                </Field>
                <Field
                  label={t("proxy.password")}
                  htmlFor={`${formId}-password`}
                  hint={t("proxy.passwordHint")}
                  hintPresentation="tooltip"
                >
                  <PasswordInput
                    id={`${formId}-password`}
                    autoComplete="new-password"
                    value={groupDraft.authPassword ?? ""}
                    onChange={(event) =>
                      setGroupDraft({ ...groupDraft, authPassword: event.target.value })
                    }
                  />
                </Field>
              </>
            ) : null}
          </fieldset>
          <SwitchRow
            label={t("proxy.autoStart")}
            hint={t("proxy.autoStartHint")}
            hintPresentation="tooltip"
            checked={groupDraft.autoStart}
            onChange={(autoStart) => setGroupDraft({ ...groupDraft, autoStart })}
          />
          <SwitchRow
            label={t("proxy.autoRetry")}
            hint={t("proxy.autoRetryHint")}
            hintPresentation="tooltip"
            checked={groupDraft.autoRetry}
            onChange={(autoRetry) => setGroupDraft({ ...groupDraft, autoRetry })}
          />
          {formError ? (
            <p role="alert" className="td-field__error">
              {formError}
            </p>
          ) : null}
          <div className="proxy-editor__actions">
            <Button
              variant="ghost"
              onClick={() => {
                setGroupDraft(null);
                setFormError(null);
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !groupDraft.name.trim()}>
              {t("common.save")}
            </Button>
          </div>
        </form>
      ) : null}
      <ProxyRouteEditor model={model} />
    </section>
  );
}

import { useProxySection } from "./useProxySection";

import { ProxyRouteEditor } from "./ProxyRouteEditor";
