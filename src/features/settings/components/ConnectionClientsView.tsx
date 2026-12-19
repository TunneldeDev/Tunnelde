import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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
} as const;
type Run = (method: ExternalMethod, action: ClientAction) => Promise<ClientSettings>;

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
  const [clients, setClients] = useState<Partial<Record<ExternalMethod, ClientSettings>>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const running = useRef<Promise<void> | null>(null);
  useBusyGuard(!!pending);

  const perform = useCallback(
    async (method: ExternalMethod, action: ClientAction) => {
      if (!live || running.current) return;
      const operation = (async () => {
        setPending(method + ":" + action);
        setError("");
        try {
          const result = await Promise.resolve().then(() => run(method, action));
          setClients((current) => ({ ...current, [method]: result }));
        } catch (reason) {
          setError(presentError(reason));
        } finally {
          running.current = null;
          setPending(null);
        }
      })();
      running.current = operation;
      await operation;
    },
    [live, run],
  );

  useEffect(() => {
    if (!live) return;
    let active = true;
    const detect = async () => {
      if (running.current) await running.current;
      if (!active) return;
      const operation = (async () => {
        setPending("detect");
        await Promise.resolve();
        for (const method of methods) {
          if (!active) break;
          try {
            const result = await run(method, "detect");
            if (active) setClients((current) => ({ ...current, [method]: result }));
          } catch (reason) {
            if (active) setError(presentError(reason));
          }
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
  }, [live, run]);

  return (
    <section className="settings-subsection" aria-label={t("connectionClients.title")}>
      <h3 className="settings-subtitle">{t("connectionClients.title")}</h3>
      <div className="settings-preference-group__body">
        <p className="settings-hint">{t("connectionClients.description")}</p>
        {methods.map((method) => {
          const result = clients[method];
          const client = result?.client;
          return (
            <section className="settings-preference-group" key={method} aria-label={
              method === "serial" ? t("connectionMethods.serial") : t(methodLabels[method])
            }>
              <h4 className="settings-preference-group__title">
                {method === "serial" ? t("connectionMethods.serial") : t(methodLabels[method])}
                {client ? " · " + client.name : ""}
              </h4>
              {client ? (
                <>
                  <p className="settings-hint" role="status" aria-live="polite">
                    {t(
                      client.installed ? "connectionClients.detected" :
                        client.selected ? "connectionClients.invalid" : "connectionClients.missing",
                      { client: client.name },
                    )}
                  </p>
                  {client.path ? (
                    <code className="plugin-install-path" style={{ display: "block", overflowWrap: "anywhere" }}>
                      {client.path}
                    </code>
                  ) : null}
                  <p className="settings-hint">
                    {t(result.manual ? "connectionClients.guideSource" : "connectionClients.installSource", {
                      source: result.source,
                    })}
                  </p>
                  {result.started ? <p className="settings-hint" role="status">{t("connectionClients.started")}</p> : null}
                </>
              ) : (
                <p className="settings-hint" role="status">{t("connectionClients.checking")}</p>
              )}
              <div className="settings-actions">
                <Button size="sm" disabled={!live || !!pending} onClick={() => void perform(method, "detect")}>
                  {t("connectionClients.detect")}
                </Button>
                <Button size="sm" disabled={!live || !!pending} onClick={() => void perform(method, "choose")}>
                  {t("connectionClients.choose")}
                </Button>
                {client?.selected ? (
                  <Button size="sm" disabled={!live || !!pending} onClick={() => void perform(method, "automatic")}>
                    {t("connectionClients.automatic")}
                  </Button>
                ) : null}
                <Button size="sm" disabled={!live || !!pending} onClick={() => void perform(method, "install")}>
                  {t(pending === method + ":install" ? "connectionClients.installing" : "connectionClients.install")}
                </Button>
              </div>
            </section>
          );
        })}
        {error ? <p className="panel__error" role="alert">{error}</p> : null}
      </div>
    </section>
  );
}
