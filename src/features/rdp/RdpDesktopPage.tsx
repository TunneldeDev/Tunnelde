import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { RdpToolbar } from "./RdpToolbar";
import { RdpConnectionStatus } from "./RdpConnectionStatus";
import { RdpCertificateReview } from "./RdpCertificateReview";
import type { DesktopHostProfile, DesktopHostTarget } from "@/lib/api/desktopHosts";
import { isRdpDisplay, type RdpDisplay } from "./display";
import { validHost, validPort } from "@/features/connect/methods/validation";
import { rdpApi, type RdpConnectionTarget, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { api as ipcApi } from "@/lib/api/ipc";
import { nativeEvents } from "@/lib/events/native";
import { notifyError } from "@/lib/api/errors";
import { useRdpLoginActions } from "./useRdpLoginActions";
import { RdpAdvancedSettingsDialog } from "./RdpAdvancedSettings";
import { createRdpFaultReporter } from "./diagnostics";
import { RdpSurface } from "./RdpSurface";
import { retainRemoteDesktopTarget } from "@/store/workspace/remoteDesktop";
import { remoteDesktopTitle } from "@/lib/session/workspace/remoteDesktopTitle";
import { usePanelViewState, usePanelViewController } from "@/lib/panels/state/viewState";
import { useRdpPassword } from "./useRdpPassword";
import { useRdpSavedProfile } from "./useRdpSavedProfile";
import { useRdpSavedPassword } from "./useRdpSavedPassword";
import { useRdpAutoConnect } from "./useRdpAutoConnect";
import { readRdpProfileHandoff, useRdpSavedTarget } from "./profileHandoff";
import { useRdpFullscreen } from "./useRdpFullscreen";
import type { RdpDesktopServices } from "./windowServices";
import { useBackgroundGuard } from "@/lib/session/workspace/viewState";
import { useHosts } from "@/store/hosts/hosts";
import { matchesSavedRdpConnection } from "./savedHostUsage";
import { isLoginDraft, type LoginDraft } from "./loginDraft";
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
    inputEpoch: 0,
    revision: 0,
    status: "disconnected",
    error: null,
    certificate: null,
  };
}

const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

export function RdpDesktopPage({ sessionId, target, active, visible, services }: Props) {
  const { t } = useTranslation();
  const panelController = usePanelViewController();
  const api = services?.api ?? rdpApi;
  const [profileHandoff] = useState(() =>
    services?.password ? readRdpProfileHandoff(panelController, target) : null,
  );
  const [snapshot, setSnapshot] = useState(() => initialSession(sessionId));
  const [draft, setDraft] = usePanelViewState<LoginDraft>(
    "rdp.login",
    {
      host: target.host,
      port: String(target.port),
      username: target.username ?? "",
      domain: "",
    },
    isLoginDraft,
  );
  const {
    password,
    setPassword,
    clearPassword,
    writePassword,
    ready,
    recovered,
    error: passwordError,
    securityEpoch,
    securityVersion,
  } = useRdpPassword(services?.password, {
    hostId: target.hostId ?? null,
    host: draft.host,
    port: draft.port,
    username: draft.username,
    domain: draft.domain,
  });
  const [loginAttempt] = useState(() => createStore<AbortController | null>(() => null));
  const pending = useStore(loginAttempt, (attempt) => attempt !== null);
  const [trustPending, setTrustPending] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const connectionFault = useRef(createRdpFaultReporter("connection"));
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
  const [restoredDraft] = useState(() => !!panelController?.read("rdp.login", isLoginDraft));
  const viewActive = useRef(active && visible);
  const viewSpan = useRef(0);
  const page = useRef<HTMLElement>(null);
  const toolbar = useRef<HTMLElement>(null);
  const keyboardHintId = `rdp-keyboard-hint-${sessionId}`;
  const { fullscreen, toggleFullscreen } = useRdpFullscreen(
    page,
    active && visible && (snapshot.status === "connected" || snapshot.status === "reconnecting"),
  );
  useLayoutEffect(() => {
    const span = viewSpan.current;
    viewActive.current = active && visible;
    return () => {
      viewActive.current = false;
      viewSpan.current = span + 1;
    };
  }, [active, visible, api]);
  const endpoint = useRef(draft);
  useLayoutEffect(() => {
    endpoint.current = draft;
  }, [draft]);
  const currentConnect = useRef<() => Promise<void>>(async () => {});
  const snapshotRef = useRef(snapshot);
  const savedTargetRef = useRef<DesktopHostTarget | null>(null);
  const markedGenerations = useRef(new Set<string>());
  const savedTarget = useRdpSavedTarget(target, draft);
  const {
    available: savedPasswordAvailable,
    missing: savedPasswordMissing,
    confirm: confirmSavedPassword,
    invalidate: invalidateSavedPassword,
  } = useRdpSavedPassword({ api, target: savedTarget, securityVersion }, draft.domain, remember);
  const {
    acceptProfile: acceptAutoProfile,
    cancel: cancelAutoConnect,
    consume: consumeAutoConnect,
  } = useRdpAutoConnect(
    { api, target: savedTarget, securityVersion },
    draft.domain,
    restoredDraft,
    securityEpoch,
  );
  useLayoutEffect(() => {
    savedTargetRef.current = savedTarget;
  }, [savedTarget]);

  const markConnectedHost = useCallback(
    (next: RdpSessionSnapshot) => {
      if (
        next.status !== "connected" ||
        next.sessionId !== sessionId ||
        !next.target ||
        next.inputEpoch > 0
      )
        return;
      const expected = savedTargetRef.current;
      if (!expected) return;
      const host = useHosts.getState().hosts.find((item) => item.id === expected.hostId);
      if (!host || !matchesSavedRdpConnection(expected, next.target, host)) return;
      const key = `${sessionId}:${next.generation}`;
      if (markedGenerations.current.has(key)) return;
      markedGenerations.current.add(key);
      void ipcApi.markHostUsed(host.id).catch(() => undefined);
    },
    [sessionId],
  );

  const applyProfile = useCallback(
    (profile: DesktopHostProfile) => {
      acceptAutoProfile(profile.options.domain, !!profile.password);
      confirmSavedPassword(profile.options.domain, !!profile.password);
      setPassword(profile.password ?? "");
      setRemember(profile.password !== null);
      setDraft((current) => ({ ...current, domain: profile.options.domain }));
      setDisplay(profile.options.display);
      setOptions(normalizeRdpOptions(profile.options));
    },
    [
      setPassword,
      setRemember,
      setDraft,
      setDisplay,
      setOptions,
      confirmSavedPassword,
      acceptAutoProfile,
    ],
  );
  const profileError = useCallback((reason: unknown) => {
    void notifyError(reason, { domain: "rdp", operation: "loadProfile" });
  }, []);
  const { profileReady, profileLoaded } = useRdpSavedProfile({
    api,
    target: savedTarget,
    enabled: ready && active && visible,
    privateReady: ready,
    recovered,
    securityEpoch,
    securityVersion,
    handoff: profileHandoff,
    onLoad: applyProfile,
    onError: profileError,
  });
  useLayoutEffect(() => {
    // A stored secret may never follow an edited endpoint or login identity.
    clearPassword();
  }, [target.hostId, draft.host, draft.port, draft.username, clearPassword]);
  const cancelLoginAttempt = useCallback(() => {
    const attempt = loginAttempt.getState();
    if (!attempt) return;
    attempt.abort();
    loginAttempt.setState(null, true);
  }, [loginAttempt]);
  useEffect(() => cancelLoginAttempt, [cancelLoginAttempt]);
  useEffect(() => {
    if (!active || !visible) {
      cancelLoginAttempt();
      if (viewSpan.current > 0) cancelAutoConnect();
    }
  }, [active, visible, cancelLoginAttempt, cancelAutoConnect]);
  const effectivePending = pending && active && visible;
  useBackgroundGuard(
    effectivePending ||
      trustPending ||
      !!password ||
      snapshot.status === "probing" ||
      snapshot.status === "connecting" ||
      snapshot.status === "reconnecting" ||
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
          if (alive) connectionFault.current.failed(reason);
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
      settingsOpen ||
      !ready ||
      !profileReady ||
      !active ||
      !visible ||
      snapshot.generation === 0 ||
      snapshot.inputEpoch > 0 ||
      snapshot.status !== "disconnected" ||
      snapshot.certificate ||
      !password ||
      !savedPasswordAvailable ||
      !savedTarget ||
      !profileLoaded
    )
      return;
    if (!consumeAutoConnect()) return;
    void currentConnect.current();
  }, [
    settingsOpen,
    ready,
    profileReady,
    active,
    visible,
    snapshot,
    password,
    savedPasswordAvailable,
    consumeAutoConnect,
    savedTarget,
    profileLoaded,
  ]);

  const {
    changePassword,
    connect: connectWithSettings,
    saveProfile,
  } = useRdpLoginActions({
    api,
    sessionId,
    draft,
    password,
    remember,
    savedPasswordAvailable,
    onSavedPassword: (available) => confirmSavedPassword(draft.domain, available),
    savedTarget,
    profileReady,
    profileLoaded,
    ready,
    viewActive,
    viewSpan,
    securityEpoch,
    loginAttempt,
    checkSession: !!panelController,
    writePassword,
    setPassword,
    applySnapshot,
    retainTarget: services?.retainTarget ?? retainRemoteDesktopTarget,
    onMissingCredentials: (reconnect) => {
      void notifyError(new Error("rdp.credentialsRequired"), {
        domain: "rdp",
        operation: reconnect ? "reconnect" : "connect",
      });
    },
    onConnectionError: (reason) => connectionFault.current.failed(reason),
  });
  const connect = async (event?: FormEvent) => {
    event?.preventDefault();
    if (event) cancelAutoConnect();
    if (snapshot.status === "probing" || snapshot.certificate) return;
    if (!validHost(draft.host) || !validPort(draft.port)) {
      void notifyError(
        new Error(
          !validHost(draft.host)
            ? "connectionMethods.invalidHost"
            : "connectionMethods.invalidPort",
        ),
        { domain: "rdp", operation: "connect" },
      );
      return;
    }
    connectionFault.current.recovered();
    await connectWithSettings(display, options, false, !!event);
  };
  useLayoutEffect(() => {
    currentConnect.current = connect;
  });
  useEffect(() => {
    if (snapshot.status === "error" && snapshot.error && !snapshot.certificate) {
      connectionFault.current.failed(new Error(snapshot.error));
    } else if (snapshot.status === "connected" || snapshot.status === "connecting") {
      connectionFault.current.recovered();
    }
  }, [snapshot]);
  useEffect(() => {
    if (passwordError)
      void notifyError(passwordError, { domain: "rdp", operation: "restorePassword" });
  }, [passwordError]);

  const trustCertificate = async () => {
    const certificate = snapshot.certificate;
    if (!certificate || trustPending) return;
    setTrustPending(true);
    try {
      const next = await api.trustCertificate(
        sessionId,
        snapshot.generation,
        certificate.fingerprint,
      );
      applySnapshot(next);
    } catch (reason) {
      void notifyError(reason, { domain: "rdp", operation: "sessionAction" });
    } finally {
      setTrustPending(false);
    }
  };

  const disconnect = async () => {
    cancelAutoConnect();
    cancelLoginAttempt();
    try {
      applySnapshot(await api.disconnect(sessionId));
    } catch (reason) {
      void notifyError(reason, { domain: "rdp", operation: "sessionAction" });
    }
  };

  const saveSettings = async (
    next: RdpConnectionOptions,
    nextDisplay: RdpDisplay,
    reconnect: boolean,
    reconnectPassword?: string,
  ) => {
    if (reconnect) {
      cancelAutoConnect();
      if (!(await connectWithSettings(nextDisplay, next, true, true, reconnectPassword)))
        return false;
    } else if (!(await saveProfile(nextDisplay, next))) return false;
    setOptions(next);
    setDisplay(nextDisplay);
    return true;
  };
  const saveDisplay = (next: RdpDisplay) => {
    setDisplay(next);
    void saveProfile(next, options);
  };

  const secureAttention = async () => {
    try {
      await api.input(
        sessionId,
        snapshot.generation,
        { kind: "secureAttention" },
        snapshot.inputEpoch,
      );
    } catch (reason) {
      void notifyError(reason, { domain: "rdp", operation: "sessionAction" });
    }
  };

  const certificate = snapshot.certificate;
  const showDesktop = snapshot.status === "connected";
  const showLogin =
    snapshot.status !== "connected" &&
    snapshot.status !== "connecting" &&
    snapshot.status !== "reconnecting";

  return (
    <section ref={page} className="rdp-page" aria-label={t("rdp.title")}>
      <RdpToolbar
        ref={toolbar}
        keyboardHintId={keyboardHintId}
        endpoint={remoteDesktopTitle({
          host: draft.host || target.host,
          port: draft.port || target.port,
        })}
        status={snapshot.status}
        display={display}
        customWidth={options.customWidth}
        customHeight={options.customHeight}
        onDisplayChange={(value) => {
          if (isRdpDisplay(value)) saveDisplay(value);
        }}
        onSettings={() => setSettingsOpen(true)}
        settingsDisabled={!ready || !profileReady || pending}
        onDisconnect={() => void disconnect()}
        onSecureAttention={() => void secureAttention()}
        fullscreen={fullscreen}
        onToggleFullscreen={() => void toggleFullscreen()}
      />

      <RdpAdvancedSettingsDialog
        key={securityVersion}
        open={settingsOpen && active && visible}
        connected={snapshot.status === "connected"}
        needsPassword={!remember || !savedTarget || !profileLoaded || savedPasswordMissing}
        value={options}
        display={display}
        onClose={() => setSettingsOpen(false)}
        onSave={saveSettings}
      />

      {showDesktop ? (
        <RdpSurface
          api={api}
          onSnapshot={applySnapshot}
          key={`${snapshot.generation}:${snapshot.inputEpoch}`}
          sessionId={sessionId}
          generation={snapshot.generation}
          inputEpoch={snapshot.inputEpoch}
          visible={visible}
          active={active}
          display={display}
          customWidth={options.customWidth}
          customHeight={options.customHeight}
          applicationShortcuts={options.applicationShortcuts}
          cursorMode={options.cursorMode}
          keyboardHintId={keyboardHintId}
          onFocusToolbar={() => toolbar.current?.focus({ preventScroll: true })}
        />
      ) : (
        <div className="rdp-connection">
          <RdpConnectionStatus snapshot={snapshot} endpoint={remoteDesktopTitle(draft)} />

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
              onDomainChange={(domain) => {
                cancelAutoConnect();
                changePassword("");
                invalidateSavedPassword();
                setDraft((current) => ({ ...current, domain }));
              }}
              password={password}
              savedPassword={savedPasswordAvailable}
              setPassword={(value) => {
                cancelAutoConnect();
                if (!value) invalidateSavedPassword();
                changePassword(value);
              }}
              savedTarget={savedTarget}
              remember={remember}
              setRemember={(value) => {
                cancelAutoConnect();
                setRemember(value);
              }}
              snapshot={snapshot}
              pending={pending}
              ready={ready}
              profileReady={profileReady}
              onConnect={(event) => void connect(event)}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}
