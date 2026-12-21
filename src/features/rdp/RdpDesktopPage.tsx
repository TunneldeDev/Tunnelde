import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { RdpToolbar } from "./RdpToolbar";
import { RdpCertificateReview } from "./RdpCertificateReview";
import { matchesSavedDesktopTarget, type DesktopHostTarget } from "@/lib/api/desktopHosts";
import { fixedDesktopSize, isRdpDisplay, type RdpDisplay } from "./display";
import { validHost, validPort } from "@/features/connect/methods/validation";
import { rdpApi, type RdpConnectionTarget, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { api as ipcApi } from "@/lib/api/ipc";
import { nativeEvents } from "@/lib/events/native";
import { presentError } from "@/lib/api/errors";
import { RdpSurface } from "./RdpSurface";
import { retainRemoteDesktopTarget } from "@/store/workspace/remoteDesktop";
import { usePanelViewState, usePanelViewController } from "@/lib/panels/state/viewState";
import { useRdpPassword } from "./useRdpPassword";
import { useRdpFullscreen } from "./useRdpFullscreen";
import type { RdpDesktopServices } from "./windowServices";
import { useBackgroundGuard } from "@/lib/session/workspace/viewState";
import { useHosts } from "@/store/hosts/hosts";
import { isLoginDraft, isValidLoginDraft, type LoginDraft } from "./loginDraft";
import { RdpLoginForm } from "./RdpLoginForm";
import {
  DEFAULT_RDP_OPTIONS,
  isRdpConnectionOptions,
  normalizeRdpOptions,
  type RdpConnectionOptions,
} from "./options";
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

const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

function asDesktopTarget(target: RdpConnectionTarget): DesktopHostTarget | null {
  if (!target.hostId) return null;
  return {
    hostId: target.hostId,
    protocol: "rdp",
    host: target.host,
    port: target.port,
    username: target.username ?? "",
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
  const [options, setOptions] = usePanelViewState<RdpConnectionOptions>(
    "rdp.options",
    DEFAULT_RDP_OPTIONS,
    isRdpConnectionOptions,
  );
  const [remember, setRemember] = usePanelViewState<boolean>("rdp.remember", true, isBoolean);
  const [profileLoadedFor, setProfileLoadedFor] = useState<DesktopHostTarget | null>(null);
  const [restoredDraft] = useState(() => !!panelController?.read("rdp.login", isLoginDraft));
  const autoConnected = useRef(false);
  const loadedTarget = useRef<DesktopHostTarget | null>(null);
  const viewActive = useRef(active && visible);
  const page = useRef<HTMLElement>(null);
  const { fullscreen, toggleFullscreen } = useRdpFullscreen(
    page,
    active && visible && snapshot.status === "connected",
    setFormError,
  );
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
  const snapshotRef = useRef(snapshot);
  const savedTargetRef = useRef<DesktopHostTarget | null>(null);
  const markedGenerations = useRef(new Set<string>());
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
  useLayoutEffect(() => {
    savedTargetRef.current = savedTarget;
  }, [savedTarget]);

  const markConnectedHost = useCallback(
    (next: RdpSessionSnapshot) => {
      if (next.status !== "connected" || next.sessionId !== sessionId || !next.target) return;
      const expected = savedTargetRef.current;
      const actual = asDesktopTarget(next.target);
      if (!expected || !actual) return;
      const host = useHosts.getState().hosts.find((item) => item.id === expected.hostId);
      if (
        !host ||
        !matchesSavedDesktopTarget(expected, host) ||
        !matchesSavedDesktopTarget(actual, host)
      ) {
        return;
      }
      const key = `${sessionId}:${next.generation}`;
      if (markedGenerations.current.has(key)) return;
      markedGenerations.current.add(key);
      void ipcApi.markHostUsed(host.id).catch(() => undefined);
    },
    [sessionId],
  );

  const profileReady = !savedTarget || profileLoadedFor === savedTarget;
  useEffect(() => {
    if (!savedTarget) return;
    if (!ready) return;
    loadedTarget.current = null;
    let alive = true;
    const epoch = securityEpoch.current;
    void api
      .profile({ action: "load", target: savedTarget })
      .then((profile) => {
        if (!alive || epoch !== securityEpoch.current) return;
        loadedTarget.current = savedTarget;
        setPassword(profile.password ?? "");
        setRemember(profile.password !== null);
        setDraft((current) => ({ ...current, domain: profile.options.domain }));
        setDisplay(profile.options.display);
        setOptions(normalizeRdpOptions(profile.options));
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
  }, [
    api,
    savedTarget,
    ready,
    setPassword,
    setDraft,
    setDisplay,
    setOptions,
    setRemember,
    securityEpoch,
  ]);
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
  const applySnapshot = useCallback(
    (next: RdpSessionSnapshot) => {
      if (
        next.target &&
        (next.target.host.toLowerCase() !== endpoint.current.host.trim().toLowerCase() ||
          next.target.port !== Number(endpoint.current.port))
      )
        return;
      const current = snapshotRef.current;
      if (next.sessionId !== current.sessionId) return;
      if (next.generation < current.generation) return;
      if (next.generation === current.generation && next.revision < current.revision) return;
      snapshotRef.current = next;
      setSnapshot(next);
      markConnectedHost(next);
    },
    [markConnectedHost],
  );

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

  const profileSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const saveProfile = useCallback(
    async (
      nextDisplay: RdpDisplay,
      nextOptions: RdpConnectionOptions,
      passwordToSave?: string,
    ): Promise<boolean> => {
      if (!savedTarget || !profileReady) return true;
      const request = {
        action: "save" as const,
        target: savedTarget,
        ...(passwordToSave === undefined ? {} : { password: passwordToSave }),
        options: { domain: draft.domain, display: nextDisplay, ...nextOptions },
      };
      const previous = profileSaveQueue.current;
      const current = previous
        .catch(() => undefined)
        .then(() => api.profile(request))
        .then(() => undefined);
      profileSaveQueue.current = current;
      try {
        await current;
        return true;
      } catch (reason) {
        setFormError(t("rdp.profileSaveFailed", { error: presentError(reason) }));
        return false;
      }
    },
    [api, draft.domain, profileReady, savedTarget, t],
  );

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
      if (!(await saveProfile(display, options, remember ? password : undefined))) return;
      if (attempt.signal.aborted) return;
      const next = await api.connect({
        sessionId,
        host: draft.host.trim(),
        port: Number(draft.port),
        username: draft.username.trim(),
        domain: draft.domain.trim() || undefined,
        password,
        ...(savedTarget ? { hostId: savedTarget.hostId } : {}),
        ...fixedDesktopSize(display, options.customWidth, options.customHeight),
        ...options,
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

  const saveOptions = (next: RdpConnectionOptions) => {
    setOptions(next);
    void saveProfile(display, next);
  };

  const saveDisplay = (next: RdpDisplay) => {
    setDisplay(next);
    void saveProfile(next, options);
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
    <section ref={page} className="rdp-page" aria-label={t("rdp.title")}>
      <RdpToolbar
        endpoint={`${draft.host || target.host}:${draft.port || target.port}`}
        status={snapshot.status}
        display={display}
        customWidth={options.customWidth}
        customHeight={options.customHeight}
        onDisplayChange={(value) => {
          if (isRdpDisplay(value)) saveDisplay(value);
        }}
        onDisconnect={() => void disconnect()}
        onSecureAttention={() => void secureAttention()}
        fullscreen={fullscreen}
        onToggleFullscreen={() => void toggleFullscreen()}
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
          customWidth={options.customWidth}
          customHeight={options.customHeight}
          applicationShortcuts={options.applicationShortcuts}
          cursorMode={options.cursorMode}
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
            <RdpLoginForm
              sessionId={sessionId}
              draft={draft}
              setDraft={setDraft}
              password={password}
              setPassword={setPassword}
              options={options}
              saveOptions={saveOptions}
              display={display}
              onDisplayChange={saveDisplay}
              savedTarget={savedTarget}
              remember={remember}
              setRemember={setRemember}
              snapshot={snapshot}
              pending={pending}
              ready={ready}
              profileReady={profileReady}
              formError={formError}
              onConnect={(event) => void connect(event)}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}
