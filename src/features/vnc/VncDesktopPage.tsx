import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import RFB from "@novnc/novnc";
import { CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import { validHost, validPort } from "@/features/connect/methods/validation";
import { useSecurity } from "@/features/security/api";
import type { VncTarget } from "@/lib/api/vnc";
import { useBackgroundGuard } from "@/lib/session/workspace/viewState";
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
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [credentialTarget, setCredentialTarget] = useState("");
  const [needs, setNeeds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [server, setServer] = useState<{ client: RFB; fingerprint: string } | null>(null);
  const [fit, setFit] = useState(true);
  const locked = useSecurity((state) => state.status?.locked ?? false);
  const busy = status === "connecting" || status === "connected";
  useBackgroundGuard(busy || !!password);

  const release = useCallback(() => {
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

  const connect = (event: FormEvent) => {
    event.preventDefault();
    if (useSecurity.getState().status?.locked) return;
    if (needs.length && client.current) {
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
    const transport = new VncSocket(sessionId);
    let rfb: RFB;
    try {
      rfb = new RFB(surface.current, transport, {
        shared: true,
        credentials: { ...(username ? { username } : {}), ...(password ? { password } : {}) },
      });
    } catch {
      transport.close();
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
    });
    rfb.addEventListener("disconnect", (event) => {
      if (client.current !== rfb) return;
      client.current = null;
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
    void transport.open({ host: host.trim(), port: Number(port) });
  };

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
          }}
        >
          {t("vnc.fit")}
        </Button>
        <Button size="sm" disabled={!busy} onClick={disconnect}>
          {t("vnc.disconnect")}
        </Button>
      </header>
      {status !== "connected" && (!busy || needs.length > 0) ? (
        <form className="vnc-login" onSubmit={connect}>
          <Field label={t("host.address")} htmlFor={id + "-host"}>
            <Input
              id={id + "-host"}
              value={host}
              onChange={(event) => setHost(event.target.value)}
              disabled={busy}
              required
            />
          </Field>
          <Field label={t("host.port")} htmlFor={id + "-port"}>
            <Input
              id={id + "-port"}
              value={port}
              onChange={(event) => setPort(event.target.value)}
              disabled={busy}
              inputMode="numeric"
              required
            />
          </Field>
          <Field label={t("vnc.username")} htmlFor={id + "-username"}>
            <Input
              id={id + "-username"}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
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
          {needs.includes("target") ? (
            <Field label={t("vnc.target")} htmlFor={id + "-target"}>
              <Input
                id={id + "-target"}
                value={credentialTarget}
                onChange={(event) => setCredentialTarget(event.target.value)}
              />
            </Field>
          ) : null}
          <p className="vnc-hint">{t("vnc.transportHint")}</p>
          <Button type="submit" disabled={locked}>
            {t("vnc.connect")}
          </Button>
        </form>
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
