import { useTranslation } from "react-i18next";
import { Field } from "./Field";
import { PasswordInput, type PasswordInputProps } from "./PasswordInput";

interface Props extends Omit<PasswordInputProps, "value"> {
  id: string;
  value: string;
  saved: boolean;
  label?: string;
}

/** Presentation only. Credential ownership and submission stay with the caller. */
export function SavedPasswordField({ saved, value, label, ...input }: Props) {
  const { t } = useTranslation();
  return (
    <Field
      label={label ?? t("connect.password")}
      htmlFor={input.id}
      hint={saved && !value ? t("connect.savedHint") : undefined}
    >
      <PasswordInput {...input} value={value} placeholder={saved ? "••••••••" : undefined} />
    </Field>
  );
}
