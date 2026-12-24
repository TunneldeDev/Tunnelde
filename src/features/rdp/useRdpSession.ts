import { useEffect, useState } from "react";
import type { StoreApi } from "zustand/vanilla";
import { nativeEvents } from "@/lib/events/native";
import type { DesktopHostTarget } from "@/lib/api/desktopHosts";
import type { RdpSessionSnapshot } from "@/lib/api/rdp";
import { endpointError, type LoginDraft } from "./loginDraft";
import type { RdpDesktopApi } from "./windowServices";

export function useRdpSession({
  api,
  sessionId,
  active,
  visible,
  draft,
  savedTarget,
  loginAttempt,
  applySnapshot,
  onFailure,
}: {
  api: RdpDesktopApi;
  sessionId: string;
  active: boolean;
  visible: boolean;
  draft: LoginDraft;
  savedTarget: DesktopHostTarget | null;
  loginAttempt: StoreApi<AbortController | null>;
  applySnapshot: (next: RdpSessionSnapshot) => void;
  onFailure: (reason: unknown) => void;
}) {
  const [probeFailed, setProbeFailed] = useState(false);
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
    if (!active || !visible || endpointError(draft.host, draft.port)) return;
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
          if (!alive) return;
          setProbeFailed(true);
          onFailure(reason);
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
    onFailure,
  ]);
  return probeFailed;
}
