import type { Dispatch, FormEvent, SetStateAction, ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { SavedPasswordField } from "@/components/ui/form/SavedPasswordField";
import { SwitchRow } from "@/components/ui/form/Switch";
import type { DesktopHostTarget } from "@/lib/api/desktopHosts";
import type { RdpSessionSnapshot } from "@/lib/api/rdp";
import type { LoginDraft } from "@/features/rdp/loginDraft";
import "@/features/rdp/rdp.css";

export interface HostLogin {
  id: string;
  fields: ReactNode;
  settings?: ReactNode;
  disabled?: boolean;
}
export type RenderHostLogin = (login: HostLogin) => ReactNode;

interface Props {
  sessionId: string;
  draft: LoginDraft;
  setDraft: Dispatch<SetStateAction<LoginDraft>>;
  onDomainChange?: (domain: string) => void;
  password: string;
  savedPassword: boolean;
  setPassword: (value: string) => void;
  savedTarget: DesktopHostTarget | null;
  remember: boolean;
  setRemember: (value: boolean) => void;
  snapshot?: RdpSessionSnapshot;
  hostFormId?: string;
  protocol?: "rdp" | "vnc";
  endpointLocked?: boolean;
  children?: ReactNode;
  pending: boolean;
  ready: boolean;
  profileReady: boolean;
  onConnect: (event: FormEvent<HTMLFormElement>) => void;
}

export function DesktopLoginForm({
  sessionId,
  draft,
  setDraft,
  onDomainChange,
  password,
  savedPassword,
  setPassword,
  savedTarget,
  remember,
  setRemember,
  snapshot,
  hostFormId,
  protocol = "rdp",
  endpointLocked,
  children,
  pending,
  ready,
  profileReady,
  onConnect,
}: Props) {
  const { t } = useTranslation();

  const vnc = protocol === "vnc";
  const passwordField = (
    <SavedPasswordField
      id={vnc ? sessionId + "-password" : `rdp-password-${sessionId}`}
      label={vnc ? t("vnc.password") : undefined}
      saved={savedPassword}
      disabled={!ready || !profileReady}
      autoComplete="off"
      value={password}
      onChange={(event) => setPassword(event.target.value)}
    />
  );
  return (
    <form
      id={hostFormId}
      className={vnc ? "desktop-login vnc-login" : "desktop-login"}
      data-replace-preview={hostFormId ? true : undefined}
      onSubmit={onConnect}
      aria-busy={pending}
    >
      {!hostFormId && !vnc && <h2>{t("rdp.signIn")}</h2>}
      <div className="form-row">
        <Field label={t("host.address")} htmlFor={`rdp-host-${sessionId}`} className="grow">
          <Input
            id={`rdp-host-${sessionId}`}
            disabled={endpointLocked}
            value={draft.host}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setDraft((current) => ({ ...current, host: event.target.value }))}
          />
        </Field>
        <Field label={t("host.port")} htmlFor={`rdp-port-${sessionId}`} className="port">
          <Input
            id={`rdp-port-${sessionId}`}
            inputMode="numeric"
            disabled={endpointLocked}
            value={draft.port}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                port: event.target.value.replace(/[^\d]/g, ""),
              }))
            }
          />
        </Field>
      </div>
      <div className="form-row">
        <Field
          label={t(vnc ? "vnc.username" : "host.username")}
          htmlFor={`rdp-username-${sessionId}`}
          className="grow"
        >
          <Input
            id={`rdp-username-${sessionId}`}
            value={draft.username}
            disabled={!!hostFormId && endpointLocked}
            autoComplete="username"
            spellCheck={false}
            onChange={(event) =>
              setDraft((current) => ({ ...current, username: event.target.value }))
            }
          />
        </Field>
        {vnc ? (
          passwordField
        ) : (
          <Field label={t("rdp.domain")} htmlFor={`rdp-domain-${sessionId}`} className="grow">
            <Input
              id={`rdp-domain-${sessionId}`}
              disabled={!ready || !profileReady}
              value={draft.domain}
              autoComplete="organization"
              onChange={(event) => onDomainChange?.(event.target.value)}
            />
          </Field>
        )}
      </div>
      {!vnc && passwordField}
      {children}
      {savedTarget ? (
        <SwitchRow
          label={t("connect.remember")}
          checked={remember}
          onChange={setRemember}
          disabled={!ready || !profileReady}
        />
      ) : null}
      {vnc && <p className="vnc-hint">{t("vnc.transportHint")}</p>}
      {!hostFormId && (
        <div className="desktop-login__actions">
          <Button
            type="submit"
            variant="primary"
            disabled={
              pending ||
              !ready ||
              !profileReady ||
              snapshot?.status === "probing" ||
              !!snapshot?.certificate
            }
            leading={pending ? <RefreshCw size={13} /> : undefined}
          >
            {t(pending ? "rdp.connecting" : "terminal.connect")}
          </Button>
        </div>
      )}
    </form>
  );
}
