import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { Field, Input } from "@/components/ui/form/Field";
import { CredentialDialog, ConnectionPassword } from "@/features/connect/CredentialDialog";
import { DesktopLoginForm } from "@/features/connect/DesktopLoginForm";
import { remoteDesktopTitle } from "@/lib/session/workspace/remoteDesktopTitle";

interface Props extends Omit<ComponentProps<typeof DesktopLoginForm>, "onConnect" | "protocol"> {
  onConnect(): void;
  onCancel?: () => void;
  requireUsername: boolean;
}

export function RdpLogin({ onCancel, onConnect, requireUsername, ...props }: Props) {
  const { t } = useTranslation();
  if (!onCancel) {
    return (
      <DesktopLoginForm
        {...props}
        onConnect={(event) => {
          event.preventDefault();
          onConnect();
        }}
      />
    );
  }
  const { draft, setDraft, password, savedPassword, pending, sessionId } = props;
  const account = requireUsername
    ? ""
    : (draft.domain ? draft.domain + "\\" : "") + draft.username + "@";
  const canConnect = !pending && !!draft.username.trim() && (!!password || savedPassword);
  return (
    <CredentialDialog
      title={t("rdp.signIn")}
      target={account + remoteDesktopTitle(draft)}
      busy={pending}
      canConnect={canConnect}
      onClose={onCancel}
      onSubmit={onConnect}
    >
      {requireUsername && (
        <Field label={t("host.username")} htmlFor={sessionId + "-username"}>
          <Input
            id={sessionId + "-username"}
            autoFocus
            value={draft.username}
            autoComplete="username"
            onChange={(event) =>
              setDraft((current) => ({ ...current, username: event.target.value }))
            }
          />
        </Field>
      )}
      <ConnectionPassword
        id={"rdp-password-" + sessionId}
        saved={savedPassword}
        disabled={pending}
        autoFocus={!requireUsername}
        value={password}
        onChange={props.setPassword}
        onSubmit={() => {
          if (canConnect) onConnect();
        }}
        remember={props.remember}
        onRemember={props.savedTarget ? props.setRemember : undefined}
      />
    </CredentialDialog>
  );
}
