import type { Dispatch, FormEvent, SetStateAction } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import { SwitchRow } from "@/components/ui/form/Switch";
import type { DesktopHostTarget } from "@/lib/api/desktopHosts";
import type { RdpSessionSnapshot } from "@/lib/api/rdp";
import type { LoginDraft } from "./loginDraft";
import { RdpAdvancedSettings } from "./RdpAdvancedSettings";
import type { RdpDisplay } from "./display";
import type { RdpConnectionOptions } from "./options";

interface Props {
  sessionId: string;
  draft: LoginDraft;
  setDraft: Dispatch<SetStateAction<LoginDraft>>;
  password: string;
  setPassword: (value: string) => void;
  options: RdpConnectionOptions;
  saveOptions: (value: RdpConnectionOptions) => void;
  display: RdpDisplay;
  onDisplayChange: (value: RdpDisplay) => void;
  savedTarget: DesktopHostTarget | null;
  remember: boolean;
  setRemember: (value: boolean) => void;
  snapshot: RdpSessionSnapshot;
  pending: boolean;
  ready: boolean;
  profileReady: boolean;
  formError: string;
  onConnect: (event: FormEvent<HTMLFormElement>) => void;
}

export function RdpLoginForm({
  sessionId,
  draft,
  setDraft,
  password,
  setPassword,
  options,
  saveOptions,
  display,
  onDisplayChange,
  savedTarget,
  remember,
  setRemember,
  snapshot,
  pending,
  ready,
  profileReady,
  formError,
  onConnect,
}: Props) {
  const { t } = useTranslation();

  return (
    <form className="rdp-login" onSubmit={onConnect} aria-busy={pending}>
      <h2>{t("rdp.signIn")}</h2>
      <div className="form-row">
        <Field label={t("host.address")} htmlFor={`rdp-host-${sessionId}`} className="grow">
          <Input
            id={`rdp-host-${sessionId}`}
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
        <Field label={t("host.username")} htmlFor={`rdp-username-${sessionId}`} className="grow">
          <Input
            id={`rdp-username-${sessionId}`}
            value={draft.username}
            autoComplete="username"
            spellCheck={false}
            onChange={(event) =>
              setDraft((current) => ({ ...current, username: event.target.value }))
            }
          />
        </Field>
        <Field label={t("rdp.domain")} htmlFor={`rdp-domain-${sessionId}`} className="grow">
          <Input
            id={`rdp-domain-${sessionId}`}
            disabled={!ready || !profileReady}
            value={draft.domain}
            autoComplete="organization"
            onChange={(event) =>
              setDraft((current) => ({ ...current, domain: event.target.value }))
            }
          />
        </Field>
      </div>
      <Field label={t("connect.password")} htmlFor={`rdp-password-${sessionId}`}>
        <PasswordInput
          id={`rdp-password-${sessionId}`}
          disabled={!ready || !profileReady}
          autoComplete="off"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </Field>
      <RdpAdvancedSettings
        value={options}
        onChange={saveOptions}
        display={display}
        onDisplayChange={onDisplayChange}
        disabled={!profileReady}
      />
      {savedTarget ? (
        <SwitchRow
          label={t("connect.remember")}
          checked={remember}
          onChange={setRemember}
          disabled={!ready || !profileReady}
        />
      ) : null}
      {snapshot.error ? (
        <p className="rdp-error" role="alert">
          {t(snapshot.error)}
        </p>
      ) : null}
      {formError ? (
        <p className="rdp-error" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="rdp-login__actions">
        <Button
          type="submit"
          variant="primary"
          disabled={
            pending ||
            !ready ||
            !profileReady ||
            snapshot.status === "probing" ||
            !!snapshot.certificate
          }
          leading={pending ? <RefreshCw size={13} /> : undefined}
        >
          {t(pending ? "rdp.connecting" : "rdp.connect")}
        </Button>
      </div>
    </form>
  );
}
