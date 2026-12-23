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
import { CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import { SwitchRow } from "@/components/ui/form/Switch";
import {
  desktopHostProfile,
  matchesSavedDesktopTarget,
  type DesktopHostTarget,
} from "@/lib/api/desktopHosts";
import { presentError } from "@/lib/api/errors";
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
}: {
  sessionId: string;
  target: VncTarget;
  active: boolean;
  visible: boolean;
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
  const [error, setError] = useState("");
  const [server, setServer] = useState<{ client: RFB; fingerprint: string } | null>(null);
  const [fit, setFit] = useState(true);
  const [remember, setRemember] = useState(true);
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
    setError("");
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

  const profileReady = !savedTarget || profileLoadedFor === savedTarget;
  useEffect(() => {
    if (!savedTarget) return;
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
        if (alive) setError(presentError(reason));
      })
      .finally(() => {
        if (alive) setProfileLoadedFor(savedTarget);
      });
    return () => {
      alive = false;
    };
  }, [savedTarget]);
  useEffect(() => {
    if (
      !savedTarget ||
      loadedTarget.current !== savedTarget ||
      !profileReady ||
      autoConnected.current ||
      locked ||
      !active ||
      !visible
    )
      return;
    autoConnected.current = true;
    currentConnect.current();
  }, [savedTarget, profileReady, locked, active, visible]);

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
      setError(
        t(!validHost(host) ? "connectionMethods.invalidHost" : "connectionMethods.invalidPort"),
      );
      return;
    }
    setError("");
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
      setError(t("vnc.connectionFailed"));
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
          if (client.current === rfb) setError(presentError(reason));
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
      if (!clean) setError(t("vnc.connectionFailed"));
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

  return (
    <section className="vnc-page" aria-label={t("vnc.title")}>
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
              }).catch((reason) => setError(presentError(reason)));
          }}
        >
          {t("vnc.fit")}
        </Button>
        <Button size="sm" disabled={!busy} onClick={disconnect}>
          {t("vnc.disconnect")}
        </Button>
      </header>
      {status !== "connected" && (!busy || needs.length > 0) ? (
        <div className="vnc-connection">
          <form className="vnc-login" onSubmit={connect}>
            <div className="vnc-login__row">
              <Field label={t("host.address")} htmlFor={id + "-host"}>
                <Input
                  id={id + "-host"}
                  value={host}
                  onChange={(event) => {
                    setPassword("");
                    setHost(event.target.value);
                  }}
                  disabled={busy}
                  required
                />
              </Field>
              <Field label={t("host.port")} htmlFor={id + "-port"}>
                <Input
                  id={id + "-port"}
                  value={port}
                  onChange={(event) => {
                    setPassword("");
                    setPort(event.target.value);
                  }}
                  disabled={busy}
                  inputMode="numeric"
                  required
                />
              </Field>
            </div>
            <div className="vnc-login__row">
              <Field label={t("vnc.username")} htmlFor={id + "-username"}>
                <Input
                  id={id + "-username"}
                  value={username}
                  onChange={(event) => {
                    setPassword("");
                    setUsername(event.target.value);
                  }}
                  autoComplete="username"
                />
              </Field>
              <Field label={t("vnc.password")} htmlFor={id + "-password"}>
                <PasswordInput
                  id={id + "-password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="off"
                />
              </Field>
            </div>
            {needs.includes("target") ? (
              <Field label={t("vnc.target")} htmlFor={id + "-target"}>
                <Input
                  id={id + "-target"}
                  value={credentialTarget}
                  onChange={(event) => setCredentialTarget(event.target.value)}
                />
              </Field>
            ) : null}
            {savedTarget ? (
              <SwitchRow label={t("connect.remember")} checked={remember} onChange={setRemember} />
            ) : null}
            <p className="vnc-hint">{t("vnc.transportHint")}</p>
            <div className="vnc-login__actions">
              <Button type="submit" variant="primary" disabled={locked || !profileReady}>
                {t("vnc.connect")}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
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
      {error ? (
        <p className="panel__error vnc-error" role="alert">
          <CircleAlert size={16} aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
      <div
        className="vnc-surface"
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
