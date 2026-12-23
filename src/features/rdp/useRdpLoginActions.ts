import { useLayoutEffect, useRef, type RefObject } from "react";
import type { StoreApi } from "zustand/vanilla";
import { notifyError } from "@/lib/api/errors";
import type { DesktopHostTarget } from "@/lib/api/desktopHosts";
import type { RdpSessionSnapshot } from "@/lib/api/rdp";
import type { RdpDesktopApi } from "./windowServices";
import type { LoginDraft } from "./loginDraft";
import { fixedDesktopSize, type RdpDisplay } from "./display";
import type { RdpConnectionOptions } from "./options";

interface Props {
  api: RdpDesktopApi;
  sessionId: string;
  draft: LoginDraft;
  password: string;
  remember: boolean;
  savedPasswordAvailable: boolean;
  onSavedPassword: (available: boolean) => void;
  savedTarget: DesktopHostTarget | null;
  profileReady: boolean;
  profileLoaded: boolean;
  ready: boolean;
  viewActive: RefObject<boolean>;
  viewSpan: RefObject<number>;
  securityEpoch: RefObject<number>;
  loginAttempt: StoreApi<AbortController | null>;
  checkSession: boolean;
  writePassword: (value: string) => Promise<unknown> | undefined;
  setPassword: (value: string) => void;
  applySnapshot: (snapshot: RdpSessionSnapshot) => void;
  retainTarget: (
    sessionId: string,
    target:
      | DesktopHostTarget
      | {
          host: string;
          port: number;
          username: string;
        },
  ) => void;
  onMissingCredentials: (reconnect: boolean) => void;
  onConnectionError: (reason: unknown) => void;
}

/** Secrets loaded for a deliberate reconnect live only in that operation. */
export function useRdpLoginActions(props: Props) {
  const current = useRef(props);
  useLayoutEffect(() => {
    current.current = props;
  });
  const passwordRevision = useRef(0);
  const clearedByUser = useRef(false);
  useLayoutEffect(() => {
    if (props.savedPasswordAvailable) clearedByUser.current = false;
  }, [props.savedPasswordAvailable]);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const changePassword = (value: string) => {
    passwordRevision.current++;
    clearedByUser.current = !value;
    props.setPassword(value);
  };
  const authority = () => {
    const captured = current.current;
    const span = captured.viewSpan.current;
    const security = captured.securityEpoch.current;
    const revision = passwordRevision.current;
    return () => {
      const next = current.current;
      return (
        next.viewActive.current &&
        next.viewSpan.current === span &&
        next.securityEpoch.current === security &&
        passwordRevision.current === revision &&
        next.api === captured.api &&
        next.savedTarget === captured.savedTarget &&
        next.draft === captured.draft &&
        next.remember === captured.remember
      );
    };
  };
  const saveProfile = async (
    display: RdpDisplay,
    options: RdpConnectionOptions,
    credential: { action: "save"; password?: string } | { action: "forget" } = { action: "save" },
  ) => {
    const p = current.current;
    if (!p.savedTarget) return true;
    if (!p.profileReady || !p.viewActive.current) return false;
    const valid = authority();
    const request = {
      ...credential,
      target: p.savedTarget,
      options: { domain: p.draft.domain, display, ...options },
    };
    const task = saveQueue.current
      .catch(() => undefined)
      .then(() => (valid() ? p.api.profile(request) : undefined));
    saveQueue.current = task;
    try {
      await task;
      return valid();
    } catch (reason) {
      if (valid()) void notifyError(reason, { domain: "rdp", operation: "saveProfile" });
      return false;
    }
  };
  const connect = async (
    display: RdpDisplay,
    options: RdpConnectionOptions,
    reconnect = false,
    explicit = false,
    reconnectPassword?: string,
  ) => {
    const p = current.current;
    if (!p.ready || !p.profileReady || !p.viewActive.current || p.loginAttempt.getState())
      return false;
    const valid = authority();
    const attempt = new AbortController();
    const admitted = () => valid() && !attempt.signal.aborted;
    p.loginAttempt.setState(attempt, true);
    try {
      let password = reconnect ? (reconnectPassword ?? "") : p.password;
      let loadedPassword = false;
      if (
        !password &&
        explicit &&
        p.remember &&
        p.profileLoaded &&
        p.savedTarget &&
        !clearedByUser.current
      ) {
        const profile = await p.api.profile({ action: "load", target: p.savedTarget });
        if (!admitted()) return false;
        if (profile.options.domain === p.draft.domain) {
          password = profile.password ?? "";
          loadedPassword = true;
        }
        p.onSavedPassword(!!password);
      }
      if (!admitted()) return false;
      if (!p.draft.username.trim() || !password) {
        p.onMissingCredentials(reconnect);
        return false;
      }
      if (p.checkSession || reconnect) {
        const session = await p.api.session(p.sessionId);
        if (!admitted()) return false;
        if (
          !reconnect &&
          session &&
          ["connected", "connecting", "reconnecting"].includes(session.status)
        ) {
          void notifyError(new Error("rdp.alreadyConnected"), {
            domain: "rdp",
            operation: "connect",
          });
          return false;
        }
      }
      if (!reconnect && !loadedPassword) await p.writePassword(password);
      if (!admitted()) return false;
      if (reconnect) {
        if (!(await saveProfile(display, options))) return false;
      } else if (explicit && !p.remember) {
        // An unchanged prefilled password can still be used for this login.
        if (!(await saveProfile(display, options, { action: "forget" }))) return false;
        p.onSavedPassword(false);
      } else if (p.remember && !loadedPassword && passwordRevision.current > 0) {
        if (!(await saveProfile(display, options, { action: "save", password }))) return false;
        p.onSavedPassword(true);
      }
      if (!admitted()) return false;
      // Resolve usable credentials and save successfully before stopping the desktop.
      if (reconnect) {
        p.applySnapshot(await p.api.disconnect(p.sessionId));
        if (!admitted()) return false;
      }
      const next = await p.api.connect({
        sessionId: p.sessionId,
        host: p.draft.host.trim(),
        port: Number(p.draft.port),
        username: p.draft.username.trim(),
        domain: p.draft.domain.trim() || undefined,
        password,
        ...(p.savedTarget ? { hostId: p.savedTarget.hostId } : {}),
        ...fixedDesktopSize(display, options.customWidth, options.customHeight),
        ...options,
      });
      if (!admitted()) return false;
      p.retainTarget(p.sessionId, {
        host: p.draft.host.trim(),
        port: Number(p.draft.port),
        username: p.draft.username.trim(),
        ...(p.savedTarget ? { hostId: p.savedTarget.hostId } : {}),
      });
      p.applySnapshot(next);
      p.setPassword("");
      return true;
    } catch (reason) {
      if (admitted()) {
        p.onConnectionError(reason);
        p.setPassword("");
      }
      return false;
    } finally {
      if (p.loginAttempt.getState() === attempt) p.loginAttempt.setState(null, true);
    }
  };
  return { changePassword, connect, saveProfile };
}
