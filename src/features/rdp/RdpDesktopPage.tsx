import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Monitor, RefreshCw, Unplug } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { validHost, validPort } from "@/features/connect/methods/validation";
import { rdpApi, type RdpConnectionTarget, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { nativeEvents } from "@/lib/events/native";
import { presentError } from "@/lib/api/errors";
import { RdpSurface } from "./RdpSurface";
import { retainRemoteDesktopTarget } from "@/store/workspace/remoteDesktop";
import { usePanelViewState, usePanelViewController } from "@/lib/panels/state/viewState";
import { useRdpPassword } from "./useRdpPassword";
import type { RdpDesktopServices } from "./windowServices";
import { useBackgroundGuard } from "@/lib/session/workspace/viewState";
import "./rdp.css";

interface Props {
  active: boolean;
  visible: boolean;
  sessionId: string;
  target: RdpConnectionTarget;
  services?: RdpDesktopServices;
}

interface LoginDraft {
  host: string;
  port: string;
  username: string;
  domain: string;
}

const isLoginDraft = (value: unknown): value is LoginDraft =>
  !!value &&
  typeof value === "object" &&
  Object.keys(value).length === 4 &&
  ["host", "port", "username", "domain"].every(
    (key) => typeof (value as Record<string, unknown>)[key] === "string",
  );

function initialSession(sessionId: string): RdpSessionSnapshot {
  return {
    sessionId,
    generation: 0,
    revision: 0,
    status: "disconnected",
    error: null,
    certificate: null,
  };
}

export function RdpDesktopPage({ sessionId, target, active, visible, services }: Props) {
  const { t } = useTranslation();
  const panelController = usePanelViewController();
  const api = services?.api ?? rdpApi;
  const { password, setPassword, ready, error: passwordError } = useRdpPassword(services?.password);
  const [snapshot, setSnapshot] = useState(() => initialSession(sessionId));
  const [draft, setDraft] = usePanelViewState<LoginDraft>(
    "rdp.login",
    {
      host: target.host,
      port: String(target.port),
      username: target.username ?? "",
      domain: "",
    },
    (value): value is LoginDraft =>
      isLoginDraft(value) &&
      validHost(value.host) &&
      validPort(value.port) &&
      value.username.length <= 512 &&
      value.domain.length <= 255,
  );
  const [loginAttempt] = useState(() => createStore<AbortController | null>(() => null));
  const pending = useStore(loginAttempt, (attempt) => attempt !== null);
  const [trustPending, setTrustPending] = useState(false);
  const [formError, setFormError] = useState("");
  const cancelLoginAttempt = useCallback(() => {
    const attempt = loginAttempt.getState();
    if (!attempt) return;
    attempt.abort();
    loginAttempt.setState(null, true);
  }, [loginAttempt]);
  useEffect(() => cancelLoginAttempt, [cancelLoginAttempt]);
  useEffect(() => {
    if (!active || !visible) cancelLoginAttempt();
  }, [active, visible, cancelLoginAttempt]);
  const effectivePending = pending && active && visible;
  useBackgroundGuard(
    effectivePending ||
      trustPending ||
      !!password ||
      snapshot.status === "connecting" ||
      snapshot.status === "connected",
  );
  const applySnapshot = useCallback((next: RdpSessionSnapshot) => {
    setSnapshot((current) => {
      if (next.sessionId !== current.sessionId) return current;
      if (next.generation < current.generation) return current;
      if (next.generation === current.generation && next.revision < current.revision)
        return current;
      return next;
    });
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const refresh = () =>
      void api
        .session(sessionId)
        .then((current) => {
          if (active && current) applySnapshot(current);
        })
        .catch(() => undefined);
    void nativeEvents
      .on(
        "rdp://session",
        (next) => {
          if (active && next.sessionId === sessionId) applySnapshot(next);
        },
        controller.signal,
      )
      .then(refresh, refresh);
    const timer = window.setInterval(refresh, 1500);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [api, applySnapshot, sessionId]);

  const connect = async (event: FormEvent) => {
    event.preventDefault();
    if (loginAttempt.getState()) return;
    if (!validHost(draft.host) || !validPort(draft.port)) {
      setFormError(
        t(
          !validHost(draft.host)
            ? "connectionMethods.invalidHost"
            : "connectionMethods.invalidPort",
        ),
      );
      return;
    }
    if (!draft.username.trim() || !password) {
      setFormError(t("rdp.credentialsRequired"));
      return;
    }
    const attempt = new AbortController();
    loginAttempt.setState(attempt, true);
    setFormError("");
    try {
      if (panelController) {
        const current = await api.session(sessionId);
        if (attempt.signal.aborted) return;
        if (current?.status === "connected" || current?.status === "connecting") {
          setFormError(t("rdp.alreadyConnected"));
          return;
        }
      }
      await services?.password.write(password);
      if (attempt.signal.aborted) return;
      const next = await api.connect({
        sessionId,
        host: draft.host.trim(),
        port: Number(draft.port),
        username: draft.username.trim(),
        domain: draft.domain.trim() || undefined,
        password,
        width: 1280,
        height: 800,
      });
      (services?.retainTarget ?? retainRemoteDesktopTarget)(sessionId, {
        host: draft.host.trim(),
        port: Number(draft.port),
        username: draft.username.trim(),
      });
      applySnapshot(next);
      setPassword("");
    } catch (reason) {
      if (!attempt.signal.aborted) {
        setFormError(presentError(reason));
        setPassword("");
      }
    } finally {
      if (loginAttempt.getState() === attempt) loginAttempt.setState(null, true);
    }
  };

  const trustCertificate = async () => {
    const certificate = snapshot.certificate;
    if (!certificate || trustPending) return;
    setTrustPending(true);
    setFormError("");
    try {
      applySnapshot(
        await api.trustCertificate(sessionId, snapshot.generation, certificate.fingerprint),
      );
    } catch (reason) {
      setFormError(presentError(reason));
    } finally {
      setTrustPending(false);
    }
  };

  const disconnect = async () => {
    try {
      applySnapshot(await api.disconnect(sessionId));
    } catch (reason) {
      setFormError(presentError(reason));
    }
  };

  const secureAttention = async () => {
    try {
      await api.input(sessionId, snapshot.generation, { kind: "secureAttention" });
    } catch (reason) {
      setFormError(presentError(reason));
    }
  };

  const certificate = snapshot.certificate;
  const showDesktop = snapshot.status === "connected";
  const showLogin = snapshot.status !== "connected" && snapshot.status !== "connecting";
  const certificateChanged = Boolean(certificate?.previousFingerprint);

  return (
    <section className="rdp-page" aria-label={t("rdp.title")}>
      <header className="rdp-toolbar">
        <div className="rdp-target">
          <Monitor size={15} aria-hidden="true" />
          <strong>
            {draft.host || target.host}:{draft.port || target.port}
          </strong>
          <span className={`rdp-status is-${snapshot.status}`} aria-hidden="true" />
          <span className="rdp-status-label" role="status" aria-live="polite">
            {t(`rdp.status.${snapshot.status}`)}
          </span>
        </div>
        {showDesktop || snapshot.status === "connecting" ? (
          <div className="rdp-toolbar__actions">
            {showDesktop ? (
              <Button size="sm" variant="secondary" onClick={() => void secureAttention()}>
                {t("rdp.sendCtrlAltDelete")}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              leading={<Unplug size={13} />}
              onClick={() => void disconnect()}
            >
              {t(snapshot.status === "connecting" ? "common.cancel" : "rdp.disconnect")}
            </Button>
          </div>
        ) : null}
      </header>

      {formError && !showLogin ? (
        <p className="rdp-error" role="alert">
          {formError}
        </p>
      ) : null}
      {passwordError ? (
        <p className="rdp-error" role="alert">
          {presentError(passwordError)}
        </p>
      ) : null}

      {showDesktop ? (
        <RdpSurface
          api={api}
          key={snapshot.generation}
          sessionId={sessionId}
          generation={snapshot.generation}
          visible={visible}
          active={active}
        />
      ) : (
        <div className="rdp-connection">
          {snapshot.status === "connecting" ? (
            <div className="rdp-placeholder" role="status">
              <span className="rdp-spinner" aria-hidden="true" />
              <strong>{t("rdp.connecting")}</strong>
              <span>
                {draft.host}:{draft.port}
              </span>
            </div>
          ) : null}

          {certificate ? (
            <section
              className={`rdp-certificate ${certificateChanged ? "is-changed" : "is-unknown"}`}
              role="alert"
            >
              <strong>
                {t(certificateChanged ? "rdp.certificateChanged" : "rdp.certificateUnknown")}
              </strong>
              <p>{t("rdp.certificateHint", { host: certificate.host, port: certificate.port })}</p>
              {certificate.previousFingerprint ? (
                <p>
                  <span>{t("rdp.previousFingerprint")}</span>
                  <code>{certificate.previousFingerprint}</code>
                </p>
              ) : null}
              <p>
                <span>{t("rdp.fingerprint")}</span>
                <code>{certificate.fingerprint}</code>
              </p>
              <Button
                variant={certificateChanged ? "danger" : "primary"}
                disabled={trustPending}
                leading={trustPending ? <RefreshCw size={13} /> : undefined}
                onClick={() => void trustCertificate()}
              >
                {t(certificateChanged ? "rdp.replaceCertificate" : "rdp.trustCertificate")}
              </Button>
            </section>
          ) : null}

          {showLogin ? (
            <form
              className="rdp-login"
              onSubmit={(event) => void connect(event)}
              aria-busy={pending}
            >
              <h2>{t("rdp.signIn")}</h2>
              <div className="form-row">
                <Field label={t("host.address")} htmlFor={`rdp-host-${sessionId}`} className="grow">
                  <Input
                    id={`rdp-host-${sessionId}`}
                    value={draft.host}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, host: event.target.value }))
                    }
                  />
                </Field>
                <Field label={t("host.port")} htmlFor={`rdp-port-${sessionId}`} className="port">
                  <Input
                    id={`rdp-port-${sessionId}`}
                    inputMode="numeric"
                    value={draft.port}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        port: event.target.value.replace(/[^\d]/g, ""),
                      }))
                    }
                  />
                </Field>
              </div>
              <div className="form-row">
                <Field
                  label={t("host.username")}
                  htmlFor={`rdp-username-${sessionId}`}
                  className="grow"
                >
                  <Input
                    id={`rdp-username-${sessionId}`}
                    value={draft.username}
                    autoComplete="username"
                    spellCheck={false}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, username: event.target.value }))
                    }
                  />
                </Field>
                <Field label={t("rdp.domain")} htmlFor={`rdp-domain-${sessionId}`} className="grow">
                  <Input
                    id={`rdp-domain-${sessionId}`}
                    value={draft.domain}
                    autoComplete="organization"
                    spellCheck={false}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, domain: event.target.value }))
                    }
                  />
                </Field>
              </div>
              <Field label={t("connect.password")} htmlFor={`rdp-password-${sessionId}`}>
                <Input
                  id={`rdp-password-${sessionId}`}
                  type="password"
                  autoComplete="off"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </Field>
              {snapshot.error ? (
                <p className="rdp-error" role="alert">
                  {t(snapshot.error)}
                </p>
              ) : null}
              {formError ? (
                <p className="rdp-error" role="alert">
                  {formError}
                </p>
              ) : null}
              <div className="rdp-login__actions">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={pending || !ready}
                  leading={pending ? <RefreshCw size={13} /> : undefined}
                >
                  {t(pending ? "rdp.connecting" : "rdp.connect")}
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      )}
    </section>
  );
}
