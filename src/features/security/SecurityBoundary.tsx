import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field } from "@/components/ui/form/Field";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import {
  emptyProof,
  securityApi,
  useSecurity,
  type SecuritySetup,
  type SecurityStatus,
} from "./api";
import { ProofFields } from "./ProofFields";
import { SetupConfirmation } from "./SetupConfirmation";
import { securityError } from "./errors";
import { useSettings } from "@/store/preferences/settings";
import "./security.css";

function Unlock({ status }: { status: SecurityStatus }) {
  const { t } = useTranslation();
  const [proof, setProof] = useState(emptyProof);
  const [recovering, setRecovering] = useState(false);
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [setup, setSetup] = useState<SecuritySetup>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await operation();
      await useSecurity.getState().refresh();
    } catch (error) {
      setError(securityError(error, t));
    } finally {
      setProof(emptyProof());
      setBusy(false);
    }
  };
  const submit = () =>
    run(async () => {
      if (recovering) {
        const next = await securityApi.request<SecuritySetup>({
          action: "protect",
          proof,
          password,
          policy: { ...status.policy, unlock: "password" },
        });
        setPassword("");
        setRepeat("");
        setSetup(next);
      } else {
        await securityApi.request({ action: "unlock", proof });
      }
    });
  return (
    <div className="security-lock">
      <div className="security-lock__content">
        <h1>{t("appSecurity.workspaceLocked")}</h1>
        {error ? (
          <p role="alert" className="security-error">
            {error}
          </p>
        ) : null}
        {setup ? (
          <SetupConfirmation
            setup={setup}
            busy={busy}
            onConfirm={(code) =>
              void run(() => securityApi.request({ action: "confirm", id: setup.id, code }))
            }
            onCancel={() =>
              void run(async () => {
                await securityApi.request({ action: "cancel" });
                setSetup(undefined);
              })
            }
          />
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) void submit();
            }}
          >
            <ProofFields status={status} value={proof} onChange={setProof} recovery={recovering} />
            {recovering ? (
              <>
                <p>{t("appSecurity.recoveryHint")}</p>
                <Field label={t("appSecurity.newPassword")}>
                  <PasswordInput
                    aria-label={t("appSecurity.newPassword")}
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </Field>
                <Field label={t("appSecurity.repeatPassword")}>
                  <PasswordInput
                    aria-label={t("appSecurity.repeatPassword")}
                    autoComplete="new-password"
                    value={repeat}
                    onChange={(event) => setRepeat(event.target.value)}
                  />
                </Field>
              </>
            ) : null}
            <Button
              type="submit"
              disabled={
                busy || status.retryAfter > 0 || (recovering && (!password || password !== repeat))
              }
            >
              {t(recovering ? "appSecurity.recover" : "appSecurity.unlock")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setRecovering(!recovering);
                setProof(emptyProof());
                setError("");
              }}
            >
              {t(recovering ? "appSecurity.usePassword" : "appSecurity.useRecovery")}
            </Button>
            {status.retryAfter > 0 ? <p role="status">{t("appSecurity.retryLater")}</p> : null}
          </form>
        )}
      </div>
    </div>
  );
}

export function SecurityBoundary({
  children,
  satellite,
}: {
  children: ReactNode;
  satellite: boolean;
}) {
  const { t } = useTranslation();
  const status = useSecurity((state) => state.status);
  const [seenUnlocked, setSeenUnlocked] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [openMainError, setOpenMainError] = useState("");
  const native = "__TAURI_INTERNALS__" in window;
  if (status && !status.locked && !seenUnlocked) setSeenUnlocked(true);

  useEffect(() => {
    if (!native) return;
    let disposed = false;
    void useSettings.getState().load();
    const refresh = () => {
      void useSecurity
        .getState()
        .refresh()
        .then(
          () => {
            if (!disposed) setUnavailable(false);
          },
          () => {
            if (!disposed) setUnavailable(true);
          },
        );
    };
    const subscriptions = [listen("security-changed", refresh)];
    void Promise.allSettled(subscriptions).then(refresh);
    const timer = window.setInterval(refresh, 2000);
    let lastActivity = 0;
    const activity = (event: Event) => {
      const state = useSecurity.getState().status;
      if (!event.isTrusted || !state?.enabled || state.locked || Date.now() - lastActivity < 1000)
        return;
      lastActivity = Date.now();
      void securityApi.activity().catch(() => undefined);
    };
    const events = ["pointerdown", "keydown", "wheel", "pointermove"];
    for (const event of events)
      window.addEventListener(event, activity, { passive: true, capture: true });
    return () => {
      disposed = true;
      clearInterval(timer);
      for (const subscription of subscriptions)
        void subscription.then(
          (unlisten) => unlisten(),
          () => undefined,
        );
      for (const event of events) window.removeEventListener(event, activity, true);
    };
  }, [native, satellite]);

  const locked = status?.locked ?? false;
  useEffect(() => {
    if (native && !satellite && (locked || unavailable))
      void invoke("main_window_ready").catch(() => undefined);
  }, [locked, native, satellite, unavailable]);
  if (!native) return children;
  if (!status && !unavailable) return <div className="splash" role="status" />;
  const blocked = locked || unavailable;
  return (
    <>
      {seenUnlocked ? (
        <div
          className={blocked ? "security-workspace is-locked" : "security-workspace"}
          inert={blocked}
        >
          {children}
        </div>
      ) : null}
      {unavailable ? (
        <div role="alert" className="security-lock">
          {t("appSecurity.statusUnavailable")}
        </div>
      ) : (
        locked &&
        status &&
        (satellite ? (
          <div className="security-lock">
            <div className="security-lock__content">
              <h1>{t("appSecurity.workspaceLocked")}</h1>
              {openMainError ? (
                <p role="alert" className="security-error">
                  {openMainError}
                </p>
              ) : null}
              <Button
                onClick={() => {
                  setOpenMainError("");
                  void securityApi
                    .openSettings()
                    .catch((error) => setOpenMainError(securityError(error, t)));
                }}
              >
                {t("appSecurity.openMain")}
              </Button>
            </div>
          </div>
        ) : (
          <Unlock key={status.generation} status={status} />
        ))
      )}
    </>
  );
}
