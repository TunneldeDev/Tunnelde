import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert } from "lucide-react";
import { StatusDot } from "@/components/ui/display/Misc";
import { Button } from "@/components/ui/form/Button";
import type { ClientAction, ClientSettings, ExternalMethod } from "@/lib/api/connections/clients";
import { presentError } from "@/lib/api/errors";
import type { useBackgroundGuard } from "@/lib/session/workspace/viewState";

const methods: ExternalMethod[] = ["ssh", "vnc", "telnet", "rdp", "serial"];
const methodLabels = {
  ssh: "connectionClients.methods.ssh",
  vnc: "connectionClients.methods.vnc",
  telnet: "connectionClients.methods.telnet",
  rdp: "connectionClients.methods.rdp",
  serial: "connectionMethods.serial",
} as const;
type Run = (method: ExternalMethod, action: ClientAction) => Promise<ClientSettings>;
type ClientState = { result?: ClientSettings; error?: string };
type Pending = "all" | { method: ExternalMethod; action: ClientAction };

export function ConnectionClientsView({
  run,
  live = true,
  useBusyGuard,
}: {
  run: Run;
  live?: boolean;
  useBusyGuard: typeof useBackgroundGuard;
}) {
  const { t } = useTranslation();
  const [clients, setClients] = useState<Partial<Record<ExternalMethod, ClientState>>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const running = useRef<Promise<void> | null>(null);
  useBusyGuard(!!pending);

  const execute = useCallback(
    async (method: ExternalMethod, action: ClientAction, active: () => boolean = () => true) => {
      try {
        const result = await run(method, action);
        if (active()) setClients((current) => ({ ...current, [method]: { result } }));
      } catch (reason) {
        if (active()) {
          const error = presentError(reason);
          setClients((current) => ({
            ...current,
            [method]: { result: current[method]?.result, error },
          }));
        }
      }
    },
    [run],
  );

  function perform(method: ExternalMethod, action: ClientAction) {
    if (!live || running.current) return;
    setPending({ method, action });
    running.current = execute(method, action).finally(() => {
      running.current = null;
      setPending(null);
    });
  }

  useEffect(() => {
    if (!live) return;
    let active = true;
    const detect = async () => {
      if (running.current) await running.current;
      if (!active) return;
      const operation = (async () => {
        setPending("all");
        setClients({});
        await Promise.resolve();
        for (const method of methods) {
          if (!active) break;
          await execute(method, "detect", () => active);
        }
        running.current = null;
        setPending(null);
      })();
      running.current = operation;
      await operation;
    };
    void detect();
    return () => {
      active = false;
    };
  }, [live, execute]);

  return (
    <section className="settings-subsection" aria-label={t("connectionClients.title")}>
      <h3 className="settings-subtitle">{t("connectionClients.title")}</h3>
      <div className="settings-preference-group__body">
        <p className="settings-hint">{t("connectionClients.description")}</p>
        {methods.map((method) => (
          <ClientRow
            key={method}
            label={t(methodLabels[method])}
            state={clients[method]}
            disabled={!live || !!pending}
            pending={pending !== "all" && pending?.method === method ? pending.action : undefined}
            perform={(action) => perform(method, action)}
          />
        ))}
      </div>
    </section>
  );
}

function ClientRow({
  label,
  state,
  disabled,
  pending,
  perform,
}: {
  label: string;
  state?: ClientState;
  disabled: boolean;
  pending?: ClientAction;
  perform(action: ClientAction): void;
}) {
  const { t } = useTranslation();
  const result = state?.result;
  const client = result?.client;
  const checking = !state || pending === "detect";
  const error = pending ? undefined : state?.error;
  const invalid = client?.selected && !client.installed;
  const installLabel = result?.manual
    ? pending === "install"
      ? "connectionMethods.opening"
      : "connectionClients.openGuide"
    : pending === "install"
      ? "connectionClients.installing"
      : "connectionClients.install";

  return (
    <section className="settings-client" aria-label={label}>
      <div className="settings-client__head">
        <h4 className="settings-preference-group__title">{label}</h4>
        {checking ? (
          <span role="status" className="settings-row__hint">
            {t("connectionClients.checking")}
          </span>
        ) : client && !error && !invalid ? (
          <span role="status" className="settings-client__status settings-row__hint">
            <StatusDot tone={client.installed ? "ok" : "idle"} />
            {t(client.installed ? "connectionClients.detected" : "connectionClients.missing", {
              client: client.name,
            })}
          </span>
        ) : null}
      </div>
      {!checking && (error || invalid) ? (
        <div className="settings-client__error panel__error" role="alert">
          <CircleAlert size={14} aria-hidden="true" />
          {error || t("connectionClients.invalid", { client: client?.name })}
        </div>
      ) : null}
      {client?.path ? <code className="settings-client__path">{client.path}</code> : null}
      {result ? (
        <div className="settings-row__hint">
          {t(result.manual ? "connectionClients.guideSource" : "connectionClients.installSource", {
            source: result.source,
          })}
        </div>
      ) : null}
      {!pending && !error && result?.started ? (
        <div className="settings-row__hint" role="status">
          {t(result.manual ? "connectionClients.guideOpened" : "connectionClients.started")}
        </div>
      ) : null}
      <div className="settings-actions">
        <Button size="sm" disabled={disabled} onClick={() => perform("choose")}>
          {t("connectionClients.choose")}
        </Button>
        {client?.selected ? (
          <Button size="sm" disabled={disabled} onClick={() => perform("automatic")}>
            {t("connectionClients.automatic")}
          </Button>
        ) : null}
        <Button size="sm" disabled={disabled} onClick={() => perform("install")}>
          {t(installLabel)}
        </Button>
        <Button size="sm" disabled={disabled} onClick={() => perform("detect")}>
          {t("connectionClients.detect")}
        </Button>
      </div>
    </section>
  );
}
