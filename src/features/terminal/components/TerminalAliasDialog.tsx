import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { presentError } from "@/lib/api/errors";
import { TERMINAL_ALIAS_LIMIT, validTerminalAlias } from "@/store/workspace/terminalAlias";

export function TerminalAliasDialog({
  title,
  alias,
  save,
  close,
}: {
  title: string;
  alias?: string;
  save: (value: string) => void | Promise<unknown>;
  close: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [value, setValue] = useState(alias ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const invalid = !validTerminalAlias(value);
  const submit = async (next: string) => {
    if (pending.current || !validTerminalAlias(next)) return;
    pending.current = true;
    setBusy(true);
    try {
      await save(next.trim());
      close();
    } catch (failure) {
      pending.current = false;
      setBusy(false);
      setError(presentError(failure));
    }
  };
  return (
    <Dialog
      open
      title={t("tab.renameTerminal")}
      closeLabel={t("common.close")}
      dismissible={!busy}
      onClose={close}
      footer={
        <>
          {alias ? (
            <Button disabled={busy} onClick={() => void submit("")}>
              {t("common.reset")}
            </Button>
          ) : null}
          <Button variant="ghost" disabled={busy} onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" disabled={busy || invalid} onClick={() => void submit(value)}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <Field
        label={t("tab.terminalAlias")}
        htmlFor={id}
        hintPresentation="inline"
        hint={t("tab.aliasHint")}
        error={invalid ? t("tab.invalidAlias") : error}
      >
        <Input
          id={id}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={title}
          maxLength={TERMINAL_ALIAS_LIMIT}
          aria-invalid={invalid}
          disabled={busy}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setError(undefined);
            setValue(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229)
              return;
            event.preventDefault();
            if (!event.repeat) void submit(value);
          }}
        />
      </Field>
    </Dialog>
  );
}
