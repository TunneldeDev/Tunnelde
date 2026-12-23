import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Switch } from "@/components/ui/form/Field";
import { SavedPasswordField } from "@/components/ui/form/SavedPasswordField";
import { Dialog } from "@/components/ui/overlay/Dialog";

// macOS IME confirmation may report keyCode 229 after isComposing clears.
export function isCredentialSubmit(event: KeyboardEvent): boolean {
  return event.key === "Enter" && !event.isComposing && event.keyCode !== 229;
}

interface DialogProps {
  title: string;
  target: string;
  context?: ReactNode;
  children: ReactNode;
  busy: boolean;
  canConnect: boolean;
  onClose(): void;
  onSubmit(): void;
  submitLabel?: string;
}

/** Shared presentation. Protocol owners handle trust, storage and connection attempts. */
export function CredentialDialog({
  title,
  target,
  context,
  children,
  busy,
  canConnect,
  onClose,
  onSubmit,
  submitLabel,
}: DialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      title={title}
      closeLabel={t("common.close")}
      onClose={onClose}
      dismissible={!busy}
      width={440}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" disabled={!canConnect} onClick={onSubmit}>
            {submitLabel ?? t("connect.connect")}
          </Button>
        </>
      }
    >
      <div className="connect">
        {context}
        <div className="connect__target">
          <code>{target}</code>
        </div>
        {children}
      </div>
    </Dialog>
  );
}

interface PasswordProps {
  id: string;
  saved: boolean;
  disabled: boolean;
  autoFocus?: boolean;
  value: string;
  onChange(value: string): void;
  onSubmit(): void;
  remember: boolean;
  onRemember?(value: boolean): void;
  onForget?(): void;
}

export function ConnectionPassword({
  id,
  saved,
  disabled,
  autoFocus = true,
  value,
  onChange,
  onSubmit,
  remember,
  onRemember,
  onForget,
}: PasswordProps) {
  const { t } = useTranslation();
  return (
    <>
      <SavedPasswordField
        id={id}
        saved={saved}
        disabled={disabled}
        autoFocus={autoFocus}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (isCredentialSubmit(event.nativeEvent)) {
            event.preventDefault();
            onSubmit();
          }
        }}
      />
      {onRemember ? (
        <div className="connect__remember">
          <Switch
            label={t("connect.remember")}
            checked={remember}
            disabled={disabled}
            onChange={onRemember}
          />
          <span className="connect__remember-label">{t("connect.remember")}</span>
          {saved && onForget ? (
            <Button variant="ghost-danger" size="sm" disabled={disabled} onClick={onForget}>
              {t("connect.forget")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
