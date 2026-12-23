import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import RFB from "@novnc/novnc";
import { DesktopLoginForm, type RenderHostLogin } from "@/features/hosts/detail/DesktopLoginForm";
import { desktopSubmission } from "@/lib/session/connections/desktopLogin";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import {
  desktopHostProfile,
  matchesSavedDesktopTarget,
  type DesktopHostTarget,
} from "@/lib/api/desktopHosts";
import { notifyError } from "@/lib/api/errors";
import { api as ipcApi } from "@/lib/api/ipc";
import { validHost, validPort } from "@/features/connect/methods/validation";
import { useSecurity } from "@/features/security/api";
import type { VncTarget } from "@/lib/api/vnc";
import { useBackgroundGuard } from "@/lib/session/workspace/viewState";
import { useHosts } from "@/store/hosts/hosts";
import { retainVncTarget } from "@/store/workspace/vnc";
import { VncSocket } from "./VncSocket";
import "./vnc.css";

type Status = "disconnected" | "connecting" | "connected" | "error";

export function VncDesktopPage({
  sessionId,
  target,
  active,
  visible,
  renderHost,
}: {
  sessionId: string;
  target: VncTarget;
  active: boolean;
  visible: boolean;
  renderHost?: RenderHostLogin;
}) {
  const { t } = useTranslation();
  const id = useId();
  const surface = useRef<HTMLDivElement>(null);
  const client = useRef<RFB | null>(null);
  const socket = useRef<VncSocket | null>(null);
  const heldKeys = useRef(new Map<string, KeyboardEventInit>());
  const heldPointer = useRef<MouseEventInit | null>(null);
  const [status, setStatus] = useState<Status>("disconnected");
  const [host, setHost] = useState(target.host);
  const [port, setPort] = useState(String(target.port));
  const [username, setUsername] = useState(target.username ?? "");
  const [password, setPassword] = useState("");
  const [credentialTarget, setCredentialTarget] = useState("");
  const [needs, setNeeds] = useState<string[]>([]);
  const [submission] = useState(() => desktopSubmission(target));
  const [manualReady, setManualReady] = useState(false);
  const report = (reason: unknown, operation = "connect") =>
    void notifyError(reason, { domain: "vnc", operation });
  const [server, setServer] = useState<{ client: RFB; fingerprint: string } | null>(null);
  const [fit, setFit] = useState(submission?.options.fit ?? true);
  const [remember, setRemember] = useState(submission?.remember ?? true);
  const [profileLoadedFor, setProfileLoadedFor] = useState<DesktopHostTarget | null>(null);
  const autoConnected = useRef(false);
  const loadedTarget = useRef<DesktopHostTarget | null>(null);
  const currentConnect = useRef<() => void>(() => {});
  const submittedPassword = useRef("");
  const submittedTarget = useRef<DesktopHostTarget | null>(null);
  const markedClient = useRef<RFB | null>(null);
  const preferences = useRef({ remember, fit });
  useLayoutEffect(() => {
    preferences.current = { remember, fit };
  }, [remember, fit]);
  const savedTarget = useMemo<DesktopHostTarget | null>(
    () =>
      target.hostId &&
      host === target.host &&
      Number(port) === target.port &&
      username === (target.username ?? "") &&
      // Saved destinations cannot represent an XVP target/realm.
      !credentialTarget
        ? {
            hostId: target.hostId,
            protocol: "vnc",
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
      host,
      port,
      username,
      credentialTarget,
    ],
  );
  const locked = useSecurity((state) => state.status?.locked ?? false);
  const busy = status === "connecting" || status === "connected";
  useBackgroundGuard(busy || !!password);

  const release = useCallback(() => {
    submittedPassword.current = "";
    submittedTarget.current = null;
    markedClient.current = null;
    const previous = client.current;
    client.current = null;
    previous?.disconnect();
    socket.current?.close();
    socket.current = null;
    heldKeys.current.clear();
    heldPointer.current = null;
  }, []);

  const disconnect = useCallback(() => {
    release();
    setStatus("disconnected");
    setNeeds([]);
    setPassword("");
    setCredentialTarget("");
    setServer(null);
  }, [release]);

  useEffect(() => {
    // A generation change also covers a lock/unlock between status refreshes.
    return useSecurity.subscribe((state, previous) => {
      const changed =
        state.status && previous.status && state.status.generation !== previous.status.generation;
      if (!state.status?.locked && !changed) return;
      disconnect();
      setUsername("");
    });
  }, [disconnect]);

  useEffect(() => {
    if (client.current) {
      if (!active || !visible) {
        // noVNC switches viewOnly before ungrabbing its keyboard. Deliver
        // releases first so a hidden desktop cannot leave remote keys held.
        const canvas = surface.current?.querySelector("canvas");
        const keys = [...heldKeys.current.values()];
        heldKeys.current.clear();
        for (const key of keys) canvas?.dispatchEvent(new KeyboardEvent("keyup", key));
        if (heldPointer.current)
          canvas?.dispatchEvent(new MouseEvent("mouseup", { ...heldPointer.current, buttons: 0 }));
        heldPointer.current = null;
      }
      client.current.viewOnly = !(active && visible);
      if (!active || !visible) client.current.blur();
    }
  }, [active, visible]);

  useEffect(() => release, [release]);

  const [initialTarget] = useState(savedTarget);
  const manual = submission && !submission.reuseSaved && savedTarget === initialTarget;
  const applied = useRef(false);
  useLayoutEffect(() => {
    if (!submission || !manual || applied.current || locked) return;
    applied.current = true;
    setPassword(submission.takePassword());
    setManualReady(true);
  }, [locked, manual, submission]);
  const profileReady = manual ? manualReady : !savedTarget || profileLoadedFor === savedTarget;
  useEffect(() => {
    if (!savedTarget || manual) return;
    loadedTarget.current = null;
    let alive = true;
    const securityGeneration = useSecurity.getState().status?.generation;
    void desktopHostProfile({ action: "load", target: savedTarget })
      .then((profile) => {
        if (
          !alive ||
          useSecurity.getState().status?.locked ||
          useSecurity.getState().status?.generation !== securityGeneration
        )
          return;
        loadedTarget.current = savedTarget;
        setPassword(profile.password ?? "");
        setFit(profile.options.fit ?? true);
      })
      .catch((reason) => {
        if (alive) report(reason, "loadProfile");
      })
      .finally(() => {
        if (alive) setProfileLoadedFor(savedTarget);
      });
    return () => {
      alive = false;
    };
  }, [savedTarget, manual]);
  useEffect(() => {
    if (
      (!manual && (!savedTarget || loadedTarget.current !== savedTarget)) ||
      !profileReady ||
      autoConnected.current ||
      locked ||
      !active ||
      !visible
    )
      return;
    autoConnected.current = true;
    currentConnect.current();
  }, [savedTarget, manual, profileReady, locked, active, visible]);

  const connect = (event?: FormEvent) => {
    event?.preventDefault();
    if (useSecurity.getState().status?.locked) return;
    if (needs.length && client.current) {
      // Bind to credentials actually sent, before any synchronous client event.
      submittedTarget.current = savedTarget;
      submittedPassword.current = password;
      setPassword("");
      setNeeds([]);
      client.current.sendCredentials({ username, password, target: credentialTarget });
      return;
    }
    if (busy || client.current || !surface.current) return;
    if (!validHost(host) || !validPort(port)) {
      report(
        new Error(
          !validHost(host) ? "connectionMethods.invalidHost" : "connectionMethods.invalidPort",
        ),
      );
      return;
    }
    setStatus("connecting");
    submittedTarget.current = savedTarget;
    submittedPassword.current = password;
    const destination = { host: host.trim(), port: Number(port) };
    const transport = new VncSocket(sessionId);
    let rfb: RFB;
    try {
      rfb = new RFB(surface.current, transport, {
        shared: true,
        credentials: { ...(username ? { username } : {}), ...(password ? { password } : {}) },
      });
    } catch {
      transport.close();
      submittedTarget.current = null;
      submittedPassword.current = "";
      setPassword("");
      setStatus("error");
      report(new Error("vnc.connectionFailed"));
      return;
    }
    client.current = rfb;
    socket.current = transport;
    setPassword("");
    rfb.scaleViewport = fit;
    rfb.resizeSession = false;
    rfb.viewOnly = !(active && visible);
    rfb.addEventListener("connect", () => {
      if (client.current !== rfb) return;
      setStatus("connected");
      setNeeds([]);
      setServer(null);
      const submitted = submittedPassword.current;
      submittedPassword.current = "";
      const expected = submittedTarget.current;
      retainVncTarget(sessionId, destination, expected);
      const host = expected
        ? useHosts.getState().hosts.find((item) => item.id === expected.hostId)
        : undefined;
      if (!expected || !host || !matchesSavedDesktopTarget(expected, host)) return;
      if (preferences.current.remember)
        void desktopHostProfile({
          action: "save",
          target: expected,
          ...(submitted ? { password: submitted } : {}),
          options: { domain: "", display: "window", fit: preferences.current.fit },
        }).catch((reason) => {
          if (client.current === rfb) report(reason, "saveProfile");
        });
      if (markedClient.current !== rfb) {
        markedClient.current = rfb;
        void ipcApi.markHostUsed(host.id).catch(() => undefined);
      }
    });
    rfb.addEventListener("disconnect", (event) => {
      if (client.current !== rfb) return;
      client.current = null;
      submittedPassword.current = "";
      submittedTarget.current = null;
      transport.close();
      if (socket.current === transport) socket.current = null;
      const clean = (event as CustomEvent<{ clean: boolean }>).detail.clean;
      setStatus(clean ? "disconnected" : "error");
      if (!clean) report(new Error("vnc.connectionFailed"));
      setNeeds([]);
      setPassword("");
      setCredentialTarget("");
      setServer(null);
    });
    rfb.addEventListener("credentialsrequired", (event) => {
      if (client.current === rfb)
        setNeeds((event as CustomEvent<{ types: string[] }>).detail.types);
    });
    rfb.addEventListener("serververification", (event) => {
      const key = (event as CustomEvent<{ publickey: Uint8Array }>).detail.publickey;
      void crypto.subtle
        .digest("SHA-256", new Uint8Array(key))
        .then((digest) => {
          if (client.current !== rfb) return;
          const fingerprint = [...new Uint8Array(digest)]
            .map((byte) => byte.toString(16).padStart(2, "0"))
            .join(":");
          setServer({ client: rfb, fingerprint });
        })
        .catch(() => {
          if (client.current === rfb) disconnect();
        });
    });
    void transport.open(destination);
  };
  useLayoutEffect(() => {
    currentConnect.current = connect;
  });

  const showLogin = status !== "connected" && (!busy || needs.length > 0);
  const formId = renderHost && !busy ? "login-" + sessionId : undefined;
  const draft = { host, port, username, domain: "" };
  const fields = showLogin ? (
    <DesktopLoginForm
      protocol="vnc"
      sessionId={id}
      hostFormId={formId}
      draft={draft}
      setDraft={(update) => {
        const next = typeof update === "function" ? update(draft) : update;
        setPassword("");
        setHost(next.host);
        setPort(next.port);
        setUsername(next.username);
      }}
      password={password}
      savedPassword={false}
      setPassword={setPassword}
      savedTarget={savedTarget}
      remember={remember}
      setRemember={setRemember}
      pending={false}
      ready={!locked}
      profileReady={profileReady}
      endpointLocked={busy}
      onConnect={connect}
    >
      {needs.includes("target") ? (
        <Field label={t("vnc.target")} htmlFor={id + "-target"}>
          <Input
            id={id + "-target"}
            value={credentialTarget}
            onChange={(event) => setCredentialTarget(event.target.value)}
          />
        </Field>
      ) : null}
    </DesktopLoginForm>
  ) : null;
  const hostLogin =
    renderHost && formId
      ? renderHost({ id: formId, fields, disabled: locked || !profileReady })
      : null;
  return (
    <section className="vnc-page" aria-label={t("vnc.title")}>
      {!hostLogin && (
        <header className="vnc-toolbar">
          <strong>{t("vnc.title")}</strong>
          <span role="status">{t(`vnc.${status}`)}</span>
          <Button
            size="sm"
            disabled={status !== "connected"}
            onClick={() => {
              client.current?.sendCtrlAltDel();
              client.current?.focus();
            }}
          >
            Ctrl+Alt+Del
          </Button>
          <Button
            size="sm"
            aria-pressed={fit}
            onClick={() => {
              setFit(!fit);
              if (client.current) client.current.scaleViewport = !fit;
              if (savedTarget && remember)
                void desktopHostProfile({
                  action: "save",
                  target: savedTarget,
                  options: { domain: "", display: "window", fit: !fit },
                }).catch((reason) => report(reason, "saveProfile"));
            }}
          >
            {t("vnc.fit")}
          </Button>
          <Button size="sm" disabled={!busy} onClick={disconnect}>
            {t("vnc.disconnect")}
          </Button>
        </header>
      )}
      {hostLogin ?? (fields && <div className="vnc-connection">{fields}</div>)}
      {server ? (
        <div className="vnc-verification">
          <p>{t("vnc.verifyServer")}</p>
          <code>{server.fingerprint}</code>
          <Button
            onClick={() => {
              if (client.current === server.client) server.client.approveServer();
              setServer(null);
            }}
          >
            {t("vnc.trustOnce")}
          </Button>
          <Button onClick={disconnect}>{t("common.cancel")}</Button>
        </div>
      ) : null}
      <div
        className="vnc-surface"
        data-host-login={!!hostLogin}
        ref={surface}
        data-connected={status === "connected"}
        data-remote-desktop
        aria-label={t("vnc.desktop")}
        onKeyDownCapture={(event) => {
          if (client.current?.viewOnly === false)
            heldKeys.current.set(event.code, {
              key: event.key,
              code: event.code,
              keyCode: event.keyCode,
              location: event.location,
              bubbles: true,
            });
        }}
        onKeyUpCapture={(event) => heldKeys.current.delete(event.code)}
        onMouseDownCapture={(event) => {
          if (client.current?.viewOnly === false)
            heldPointer.current = { clientX: event.clientX, clientY: event.clientY, bubbles: true };
        }}
        onMouseUpCapture={(event) => {
          if (!event.buttons) heldPointer.current = null;
        }}
        onMouseMoveCapture={(event) => {
          if (heldPointer.current)
            heldPointer.current = { clientX: event.clientX, clientY: event.clientY, bubbles: true };
        }}
      />
    </section>
  );
}
