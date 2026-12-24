import i18n from "@/i18n/i18n";
import { normalizeError, notifyError } from "@/lib/api/errors";
import {
  isIpcError,
  type HostKeyInfo,
  type SshConnectRequest,
  type SshSession,
} from "@/lib/api/types";
import { toast } from "@/store/ui/toasts";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { STATUS_KEYS, type ConnectionPromptProps } from "./ConnectionPrompt";
import type { ConnectionPromptHost } from "./prompt";
export function useConnectionPrompt({
  host,
  services,
  after = "terminal",
  intent = "connect",
  initialError,
  onClose,
  onConnected,
  purpose,
  pinned = false,
  context,
}: ConnectionPromptProps) {
  const { t } = useTranslation();
  const [reviewedJumps, setReviewedJumps] = useState<ConnectionPromptHost[]>([]);
  const [jumpIds, setJumpIds] = useState<string[]>([]);
  const [jumpCredentials, setJumpCredentials] = useState<
    NonNullable<SshConnectRequest["jumpCredentials"]>
  >({});
  const [jumpSaved, setJumpSaved] = useState<Record<string, boolean>>({});
  const [rememberJumps, setRememberJumps] = useState(true);
  const [probe, setProbe] = useState<HostKeyInfo | null>(null);
  const [trusted, setTrusted] = useState(false);
  const [probing, setProbing] = useState(true);
  const [password, setPassword] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [saved, setSaved] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [forgetOpen, setForgetOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [reviewChanged, setReviewChanged] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const reportError = useCallback((cause: unknown) => {
    notifyError(cause, { domain: "connect", operation: "prompt" });
    const message = isIpcError(cause) || cause instanceof Error ? cause.message : null;
    if (message === "ssh.connectionChanged" || message === "forward.changed") {
      setReviewChanged(true);
      setTrusted(false);
      setProbe(null);
      setPassword("");
      setPassphrase("");
      setJumpCredentials({});
      setError(i18n.t("connect.reviewChanged"));
    } else {
      setError(normalizeError(cause).userMessage);
    }
  }, []);
  const alive = useRef(true);
  const pending = useRef(false);
  const probeHost = useCallback(
    (credentials?: SshConnectRequest["jumpCredentials"]) => services.probe(credentials ?? {}),
    [services],
  );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    probeHost()
      .then((info) => {
        if (!alive) {
          return;
        }
        setProbe(info);
        setTrusted(info.status === "known" && (!info.hostId || info.hostId === host.id));
      })
      .catch((cause: unknown) => {
        if (alive) {
          reportError(cause);
        }
      })
      .finally(() => {
        if (alive) {
          setProbing(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [host.id, probeHost, reportError]);

  useEffect(() => {
    if (host.source) return;
    let alive = true;
    services
      .credentialStatus(host.id)
      .then((value) => {
        if (alive) {
          setSaved(value);
        }
      })
      .catch((cause: unknown) => {
        if (alive) {
          reportError(cause);
        }
      });
    return () => {
      alive = false;
    };
  }, [host.id, host.source, services, reportError]);

  useEffect(() => {
    let active = true;
    void services
      .prepare()
      .then(async (route) => {
        if (!active) return;
        setReviewedJumps(route.jumpHosts);
        setJumpIds(route.jumpHosts.map((jump) => jump.id));
        const statuses = await Promise.all(
          route.jumpHosts.map(async ({ id }) => [id, await services.credentialStatus(id)] as const),
        );
        if (active) setJumpSaved(Object.fromEntries(statuses));
      })
      .catch((cause) => {
        if (active) reportError(cause);
      });
    return () => {
      active = false;
    };
  }, [host.id, services, reportError]);
  const verifyRoute = async () => {
    if (pending.current || reviewChanged) return;
    pending.current = true;
    setProbing(true);
    setError(null);
    setTrusted(false);
    try {
      const info = await probeHost(jumpCredentials);
      if (alive.current) {
        setProbe(info);
        setTrusted(info.status === "known" && (!info.hostId || info.hostId === host.id));
      }
    } catch (cause) {
      if (alive.current) reportError(cause);
    } finally {
      pending.current = false;
      if (alive.current) setProbing(false);
    }
  };
  const setup = intent === "installKey" && !host.source;
  const unsupported = !!host.source && host.authMethod === "agent";
  const interactive = setup || (host.authMethod !== "key" && host.authMethod !== "agent");
  const hasCredentials = !interactive || password.length > 0 || saved;
  const canConnect =
    !reviewChanged &&
    !forgetOpen &&
    trusted &&
    !probing &&
    !busy &&
    !testing &&
    !unsupported &&
    hasCredentials;
  const trust = async () => {
    if (pending.current || !probe) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    let approved = false;
    try {
      const info = await services.trust(
        probe.fingerprint,
        jumpCredentials,
        probe.hostId || host.id,
      );
      if (!alive.current) {
        return;
      }
      setProbe(info);
      const finalHost = !info.hostId || info.hostId === host.id;
      setTrusted(finalHost);
      approved = finalHost;
      if (!finalHost) {
        setProbing(true);
        try {
          const next = await probeHost(jumpCredentials);
          if (alive.current) {
            setProbe(next);
            approved = next.status === "known" && (!next.hostId || next.hostId === host.id);
            setTrusted(approved);
          }
        } finally {
          if (alive.current) setProbing(false);
        }
      }
    } catch (cause) {
      if (alive.current) {
        reportError(cause);
        if (
          (isIpcError(cause) || cause instanceof Error) &&
          cause.message === "ssh.hostKeyChanged"
        ) {
          try {
            const info = await probeHost(jumpCredentials);
            if (alive.current) {
              setProbe(info);
              setTrusted(info.status === "known" && (!info.hostId || info.hostId === host.id));
            }
          } catch (cause) {
            notifyError(cause, { domain: "connect", operation: "hostKeyRefresh" });
            // Keep the old fingerprint untrusted until the dialog is reopened.
            if (alive.current) setTrusted(false);
          }
        }
      }
    } finally {
      pending.current = false;
      if (alive.current) {
        setBusy(false);
      }
    }
    if (approved && alive.current && !setup && hasCredentials) await submit(true);
  };
  const submit = async (justApproved = false) => {
    const ready = justApproved
      ? !probing && !testing && !unsupported && hasCredentials
      : canConnect;
    if (!ready || pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    let session: SshSession | null = null;
    try {
      session = await services.connect({
        hostId: host.id,
        background: after === "background" || after === "monitor",
        purpose: purpose ?? (after === "monitor" ? "monitor" : undefined),
        jumpCredentials,
        password: interactive ? password || null : null,
        passphrase: interactive ? null : passphrase || null,
        cols: 120,
        rows: 32,
      });
    } catch (cause) {
      if (alive.current) reportError(cause);
    }
    if (!session) {
      pending.current = false;
      if (alive.current) {
        setBusy(false);
      }
      return;
    }
    if (!alive.current) return;
    if (!pinned && !host.source && interactive && remember && password.length > 0) {
      try {
        await services.credential(host.id, password);
      } catch (cause) {
        notifyError(cause, { domain: "connect", operation: "saveCredential" });
      }
    }
    if (!pinned && rememberJumps) {
      for (const [id, credentials] of Object.entries(jumpCredentials)) {
        if (credentials.password) {
          try {
            await services.credential(id, credentials.password);
          } catch (cause) {
            notifyError(cause, { domain: "connect", operation: "saveJumpCredential" });
          }
        }
      }
    }
    try {
      if (alive.current) await onConnected(session);
      if (alive.current) onClose();
    } catch (cause) {
      if (alive.current) reportError(cause);
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const forget = () => setForgetOpen(true);
  const installKey = async () => {
    if (
      pinned ||
      pending.current ||
      testing ||
      !trusted ||
      unsupported ||
      (password.length === 0 && !saved)
    ) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      // No typed password means the backend falls back to the keychain copy.
      await services.installKey(password || null, jumpCredentials);
      toast(t("connect.installKeyDone"), "success");
      if (alive.current) {
        onClose();
      }
    } catch (cause) {
      if (alive.current) {
        reportError(cause);
      }
    } finally {
      pending.current = false;
      if (alive.current) {
        setBusy(false);
      }
    }
  };
  const status = probe?.status ?? null;
  const keyStatus = status ? t(STATUS_KEYS[status]) : t("connect.probing");
  return {
    host,
    services,
    onClose,
    pinned,
    context,
    t,
    reviewedJumps,
    jumpIds,
    jumpCredentials,
    setJumpCredentials,
    jumpSaved,
    rememberJumps,
    setRememberJumps,
    probe,
    trusted,
    setTrusted,
    probing,
    password,
    setPassword,
    passphrase,
    setPassphrase,
    saved,
    setSaved,
    remember,
    setRemember,
    busy,
    forgetOpen,
    setForgetOpen,
    testing,
    setTesting,
    reviewChanged,
    error,
    alive,
    verifyRoute,
    setup,
    unsupported,
    interactive,
    canConnect,
    trust,
    submit,
    forget,
    installKey,
    status,
    keyStatus,
  };
}
