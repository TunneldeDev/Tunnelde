import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { RdpToolbar } from "./RdpToolbar";
import { RdpCertificateReview } from "./RdpCertificateReview";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import { SwitchRow } from "@/components/ui/form/Switch";
import type { DesktopHostTarget } from "@/lib/api/desktopHosts";
import { fixedDesktopSize, isRdpDisplay, type RdpDisplay } from "./display";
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
import { isLoginDraft, isValidLoginDraft, type LoginDraft } from "./loginDraft";
import "./rdp.css";

interface Props {
  active: boolean;
  visible: boolean;
  sessionId: string;
  target: RdpConnectionTarget;
  services?: RdpDesktopServices;
}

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
  const {
    password,
    setPassword,
    ready,
    error: passwordError,
    securityEpoch,
  } = useRdpPassword(services?.password);
  const [snapshot, setSnapshot] = useState(() => initialSession(sessionId));
  const [draft, setDraft] = usePanelViewState<LoginDraft>(
    "rdp.login",
    {
      host: target.host,
      port: String(target.port),
      username: target.username ?? "",
      domain: "",
    },
    (value): value is LoginDraft => isValidLoginDraft(value),
  );
  const [loginAttempt] = useState(() => createStore<AbortController | null>(() => null));
  const pending = useStore(loginAttempt, (attempt) => attempt !== null);
  const [trustPending, setTrustPending] = useState(false);
  const [formError, setFormError] = useState("");
  const [display, setDisplay] = usePanelViewState<RdpDisplay>(
    "rdp.display",
    "window",
    isRdpDisplay,
  );
  const [remember, setRemember] = useState(true);
  const [profileLoadedFor, setProfileLoadedFor] = useState<DesktopHostTarget | null>(null);
  const [restoredDraft] = useState(() => !!panelController?.read("rdp.login", isLoginDraft));
  const autoConnected = useRef(false);
  const loadedTarget = useRef<DesktopHostTarget | null>(null);
  const viewActive = useRef(active && visible);
  useLayoutEffect(() => {
    viewActive.current = active && visible;
    return () => {
      viewActive.current = false;
    };
  }, [active, visible]);
  const endpoint = useRef(draft);
  useLayoutEffect(() => {
    endpoint.current = draft;
  }, [draft]);
  const currentConnect = useRef<() => Promise<void>>(async () => {});
  const savedTarget = useMemo<DesktopHostTarget | null>(
    () =>
      target.hostId &&
      draft.host === target.host &&
      Number(draft.port) === target.port &&
      draft.username === (target.username ?? "")
        ? {
            hostId: target.hostId,
            protocol: "rdp",
            host: target.host,
            port: target.port,
            username: target.username ?? "",
          }
        : null,
    [
      target.hostId,
      target.host,
      target.port,
      target.username,
      draft.host,
      draft.port,
      draft.username,
    ],
  );

  const profileReady = !savedTarget || restoredDraft || profileLoadedFor === savedTarget;
  useEffect(() => {
    if (!savedTarget || restoredDraft) return;
    if (!ready) return;
    loadedTarget.current = null;
    let alive = true;
    const epoch = securityEpoch.current;
    void api
      .profile({ action: "load", target: savedTarget })
      .then((profile) => {
        if (!alive || epoch !== securityEpoch.current) return;
        loadedTarget.current = savedTarget;
        // An unsent private draft follows its native owner during a panel move.
        if (!restoredDraft) {
          setPassword(profile.password ?? "");
          setDraft((current) => ({ ...current, domain: profile.options.domain }));
          setDisplay(profile.options.display);
        }
      })
      .catch((reason) => {
        if (alive) setFormError(presentError(reason));
      })
      .finally(() => {
        if (alive) setProfileLoadedFor(savedTarget);
      });
    return () => {
      alive = false;
    };
  }, [api, savedTarget, ready, restoredDraft, setPassword, setDraft, setDisplay, securityEpoch]);
  useEffect(() => {
    // A stored secret may never follow an edited endpoint or login identity.
    setPassword("");
  }, [draft.host, draft.port, draft.username, setPassword]);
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
      snapshot.status === "probing" ||
      snapshot.status === "connecting" ||
      snapshot.status === "connected",
  );
  const applySnapshot = useCallback((next: RdpSessionSnapshot) => {
    if (
      next.target &&
      (next.target.host.toLowerCase() !== endpoint.current.host.trim().toLowerCase() ||
        next.target.port !== Number(endpoint.current.port))
    )
      return;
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

  useEffect(() => {
    if (!active || !visible || !validHost(draft.host) || !validPort(draft.port)) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      if (loginAttempt.getState()) return;
      void api
        .session(sessionId)
        .then(async (current) => {
          if (!alive) return;
          const sameTarget =
            !current?.target ||
            (current.target.host === draft.host && current.target.port === Number(draft.port));
          if (current && sameTarget) {
            applySnapshot(current);
            return;
          }
          if (current?.status === "probing") await api.disconnect(sessionId);
          if (!alive) return;
          const next = await api.probe(sessionId, {
            host: draft.host,
            port: Number(draft.port),
            username: draft.username,
            ...(savedTarget ? { hostId: savedTarget.hostId } : {}),
          });
          if (alive) applySnapshot(next);
        })
        .catch((reason) => {
          if (alive) setFormError(presentError(reason));
        });
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [
    api,
    applySnapshot,
    sessionId,
    draft.host,
    draft.port,
    draft.username,
    active,
    visible,
    savedTarget,
    loginAttempt,
  ]);

  useEffect(() => {
    if (
      !target.hostId ||
      restoredDraft ||
      autoConnected.current ||
      !ready ||
      !profileReady ||
      !active ||
      !visible ||
      snapshot.generation === 0 ||
      snapshot.status !== "disconnected" ||
      snapshot.certificate ||
      !password ||
      !savedTarget ||
      loadedTarget.current !== savedTarget
    )
      return;
    autoConnected.current = true;
    void currentConnect.current();
  }, [
    target.hostId,
    restoredDraft,
    ready,
    profileReady,
    active,
    visible,
    snapshot,
    password,
    savedTarget,
  ]);

  const connect = async (event?: FormEvent, justTrusted = false) => {
    event?.preventDefault();
    if (!viewActive.current || !profileReady || !ready) return;
    if (loginAttempt.getState()) return;
    if (snapshot.status === "probing" || (snapshot.certificate && !justTrusted)) return;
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
      if (savedTarget && remember) {
        await api.profile({
          action: "save",
          target: savedTarget,
          password,
          options: { domain: draft.domain, display },
        });
        if (attempt.signal.aborted) return;
      }
      const next = await api.connect({
        sessionId,
        host: draft.host.trim(),
        port: Number(draft.port),
        username: draft.username.trim(),
        domain: draft.domain.trim() || undefined,
        password,
        ...(savedTarget ? { hostId: savedTarget.hostId } : {}),
        ...fixedDesktopSize(display),
      });
      (services?.retainTarget ?? retainRemoteDesktopTarget)(sessionId, {
        host: draft.host.trim(),
        port: Number(draft.port),
        username: draft.username.trim(),
        ...(savedTarget ? { hostId: savedTarget.hostId } : {}),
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
  useLayoutEffect(() => {
    currentConnect.current = connect;
  });

  const trustCertificate = async () => {
    const certificate = snapshot.certificate;
    if (!certificate || trustPending) return;
    setTrustPending(true);
    setFormError("");
    try {
      const next = await api.trustCertificate(
        sessionId,
        snapshot.generation,
        certificate.fingerprint,
      );
      applySnapshot(next);
      if (next.status === "disconnected" && password && viewActive.current) {
        autoConnected.current = true;
        await connect(undefined, true);
      }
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

  return (
    <section className="rdp-page" aria-label={t("rdp.title")}>
      <RdpToolbar
        endpoint={`${draft.host || target.host}:${draft.port || target.port}`}
        status={snapshot.status}
        display={display}
        onDisplayChange={(value) => {
          if (!isRdpDisplay(value)) return;
          setDisplay(value);
          if (savedTarget && remember)
            void api
              .profile({
                action: "save",
                target: savedTarget,
                options: { domain: draft.domain, display: value },
              })
              .catch((reason) => setFormError(presentError(reason)));
        }}
        onDisconnect={() => void disconnect()}
        onSecureAttention={() => void secureAttention()}
      />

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
          display={display}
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
            <RdpCertificateReview
              certificate={certificate}
              pending={trustPending}
              onTrust={() => void trustCertificate()}
            />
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
                <PasswordInput
                  id={`rdp-password-${sessionId}`}
                  autoComplete="off"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </Field>
              {savedTarget ? (
                <SwitchRow
                  label={t("connect.remember")}
                  checked={remember}
                  onChange={setRemember}
                />
              ) : null}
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
                  disabled={
                    pending ||
                    !ready ||
                    !profileReady ||
                    snapshot.status === "probing" ||
                    !!snapshot.certificate
                  }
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
