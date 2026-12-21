import { Button } from "@/components/ui/form/Button";
import { Field, Input, Switch } from "@/components/ui/form/Field";
import { ConfirmDialog } from "@/components/ui/overlay/ConfirmDialog";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { type SshSession } from "@/lib/api/types";
import { cn } from "@/lib/text/format";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { type ReactNode } from "react";
import { ConnectionQuality } from "./ConnectionQuality";
import type { ConnectionPromptHost, ConnectionPromptServices } from "./prompt";

// macOS IME confirmation may report keyCode 229 after isComposing clears.
function isCredentialSubmit(event: KeyboardEvent): boolean {
  return event.key === "Enter" && !event.isComposing && event.keyCode !== 229;
}
export const STATUS_KEYS = {
  known: "connect.knownKey",
  unknown: "connect.unknownKey",
  changed: "connect.changedKey",
} as const;

export interface ConnectionPromptProps {
  host: ConnectionPromptHost;
  services: ConnectionPromptServices;
  after?: "terminal" | "sftp" | "monitor" | "processes" | "background";
  intent?: "connect" | "installKey";
  initialError?: string;
  purpose?: "forwarding" | "monitor";
  context?: ReactNode;
  /** A pinned acquisition owns consent/storage policy outside this prompt. */
  pinned?: boolean;
  onClose: () => void;
  onConnected: (session: SshSession) => void | Promise<void>;
}
export function ConnectionPrompt(props: ConnectionPromptProps) {
  const {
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
  } = useConnectionPrompt(props);

  return (
    <>
      <Dialog
        open
        title={
          setup
            ? `${t("connect.installKey")} · ${host.name}`
            : t("connect.title", { name: host.name })
        }
        closeLabel={t("common.close")}
        onClose={onClose}
        dismissible={!busy}
        width={440}
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              disabled={!canConnect}
              onClick={() => void (setup ? installKey() : submit())}
            >
              {setup ? t("connect.installKey") : t("connect.connect")}
            </Button>
          </>
        }
      >
        <div className="connect">
          {context}
          {host.source && <p className="connect__hint">{t("hostSources.connectionHint")}</p>}
          {setup ? (
            <p className="connect__hint">
              {t("connect.installKeyHint", {
                defaultValue:
                  "Sign in once with your password to add Tunnelde’s public key to this account and use key login for future connections. Existing authorized keys are preserved.",
              })}
            </p>
          ) : null}
          <div className="connect__target">
            <code>
              {host.username ? `${host.username}@` : ""}
              {host.host}:{host.port}
            </code>
          </div>

          {jumpIds.length ? (
            <div className="form-grid">
              {jumpIds.map((id) => {
                const jump = reviewedJumps.find((item) => item.id === id);
                if (!jump)
                  return (
                    <p key={id} className="connect__error">
                      {t("network.hostMissing")}
                    </p>
                  );
                if (jump.authMethod === "agent") return null;
                const key = jump.authMethod === "key";
                return (
                  <Field
                    key={id}
                    label={t("network.jumpCredential", { name: jump.name })}
                    hint={
                      jumpSaved[id] && !key
                        ? t("connect.savedHint")
                        : key
                          ? t("connect.optional")
                          : undefined
                    }
                  >
                    <Input
                      type="password"
                      aria-label={`${jump.name} · ${t(key ? "connect.passphrase" : "connect.password")}`}
                      autoComplete="off"
                      disabled={busy || probing || reviewChanged}
                      placeholder={
                        jumpSaved[id] && !key
                          ? "••••••••"
                          : t(key ? "connect.passphrase" : "connect.password")
                      }
                      value={
                        (key ? jumpCredentials[id]?.passphrase : jumpCredentials[id]?.password) ??
                        ""
                      }
                      onChange={(event) => {
                        setJumpCredentials((current) => ({
                          ...current,
                          [id]: {
                            ...current[id],
                            [key ? "passphrase" : "password"]: event.target.value,
                          },
                        }));
                        setTrusted(false);
                      }}
                    />
                  </Field>
                );
              })}
              {!pinned && (
                <Switch
                  label={t("network.jumpRemember")}
                  checked={rememberJumps}
                  onChange={setRememberJumps}
                  disabled={busy || reviewChanged}
                />
              )}
              <Button
                variant="secondary"
                size="sm"
                disabled={probing || busy || reviewChanged}
                onClick={() => void verifyRoute()}
              >
                {t("network.verifyRoute")}
              </Button>
            </div>
          ) : null}

          {!reviewChanged && (
            <div className={cn("key-box", status === "changed" && "is-danger")}>
              <div className="key-box__head">
                <span className="key-box__title">
                  {status === "known" ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
                  {probe?.hostId && probe.hostId !== host.id
                    ? t("network.keyFor", {
                        name:
                          reviewedJumps.find((h) => h.id === probe.hostId)?.name ?? probe.hostId,
                      })
                    : t("connect.hostKey")}
                </span>
                <span className={cn("key-box__status", status === "known" && "is-ok")}>
                  {probing ? t("connect.probing") : keyStatus}
                </span>
              </div>
              {probe ? <code className="key-box__fingerprint">{probe.fingerprint}</code> : null}
              {probe?.connectionTimeMs != null && !probing ? (
                <p className="connect__hint">
                  {t("connect.probeTime", { value: probe.connectionTimeMs })}
                </p>
              ) : null}
              {probe?.knownFingerprint && probe.knownFingerprint !== probe.fingerprint ? (
                <code className="key-box__fingerprint key-box__fingerprint--old">
                  {t("connect.previousKey")}: {probe.knownFingerprint}
                </code>
              ) : null}
              {status && status !== "known" ? (
                <>
                  <p className="key-box__hint">
                    {status === "unknown" ? t("connect.unknownHint") : t("connect.changedHint")}
                  </p>
                  <Button
                    size="sm"
                    variant={status === "changed" ? "danger" : "secondary"}
                    disabled={busy || testing}
                    onClick={() => void trust()}
                  >
                    {status === "changed" ? t("connect.replaceKey") : t("connect.trustHost")}
                  </Button>
                </>
              ) : null}
            </div>
          )}

          {!pinned && !reviewChanged && (
            <ConnectionQuality
              hostId={host.id}
              credentials={jumpCredentials}
              testConnection={services.test}
              cancelConnection={services.cancelTest}
              enabled={trusted && !probing && !busy && !forgetOpen}
              onTesting={setTesting}
              onKeyError={() => {
                setTrusted(false);
                void verifyRoute();
              }}
            />
          )}

          {interactive ? (
            <>
              <Field
                label={t("connect.password")}
                hint={saved && password.length === 0 ? t("connect.savedHint") : undefined}
                htmlFor="connect-password"
              >
                <Input
                  id="connect-password"
                  type="password"
                  disabled={busy || reviewChanged}
                  autoFocus
                  autoComplete="off"
                  placeholder={saved ? "••••••••" : undefined}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  onKeyDown={(event) => {
                    if (isCredentialSubmit(event.nativeEvent)) {
                      event.preventDefault();
                      void (setup ? installKey() : submit());
                    }
                  }}
                />
              </Field>
              {!setup && !host.source && !pinned ? (
                <div className="connect__remember">
                  <Switch
                    label={t("connect.remember")}
                    checked={remember}
                    disabled={busy || reviewChanged}
                    onChange={setRemember}
                  />
                  <span className="connect__remember-label">{t("connect.remember")}</span>
                  {saved ? (
                    <Button
                      variant="ghost-danger"
                      size="sm"
                      disabled={busy || reviewChanged}
                      onClick={forget}
                    >
                      {t("connect.forget")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {!setup && !host.source && !pinned ? (
                <div className="connect__actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy || testing || !trusted || (password.length === 0 && !saved)}
                    onClick={() => void installKey()}
                  >
                    {t("connect.installKey")}
                  </Button>
                </div>
              ) : null}
            </>
          ) : host.authMethod === "key" ? (
            <Field
              label={t("connect.passphrase")}
              hint={t("connect.optional")}
              htmlFor="connect-passphrase"
            >
              <Input
                id="connect-passphrase"
                type="password"
                disabled={busy || reviewChanged}
                autoFocus
                autoComplete="off"
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
                onKeyDown={(event) => {
                  if (isCredentialSubmit(event.nativeEvent)) {
                    event.preventDefault();
                    void submit();
                  }
                }}
              />
            </Field>
          ) : null}

          {!trusted && status !== null && !probing ? (
            <p className="connect__hint">{t("connect.trustHint")}</p>
          ) : null}

          {error ? <p className="connect__error">{error}</p> : null}
          {unsupported ? <p className="connect__error">{t("ssh.agentUnsupported")}</p> : null}
        </div>
      </Dialog>
      {forgetOpen ? (
        <ConfirmDialog
          title={t("connect.forgetTitle")}
          body={t("connect.forgetBody", { name: host.name })}
          confirmLabel={t("connect.forget")}
          danger
          onConfirm={async () => {
            await services.credential(host.id, null);
            if (alive.current) {
              setSaved(false);
              setPassword("");
            }
          }}
          onClose={() => setForgetOpen(false)}
        />
      ) : null}
    </>
  );
}

import { useConnectionPrompt } from "./useConnectionPrompt";
