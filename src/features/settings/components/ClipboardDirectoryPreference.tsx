import { useEffect, useId, useState } from "react";
import { CircleAlert, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, IconButton } from "@/components/ui/form/Button";
import { Input } from "@/components/ui/form/Field";
import { useLocalControlState, type SettingsControlState } from "./controlState";

const invalidPathCharacter = /[\\\p{Cc}\p{Cs}\u2028\u2029]/u;

export function validClipboardDirectory(value: string): boolean {
  return (
    value.startsWith("/") &&
    !/\p{White_Space}$/u.test(value) &&
    !invalidPathCharacter.test(value) &&
    !value.split("/").some((segment) => segment === "." || segment === "..") &&
    new TextEncoder().encode(value).byteLength <= 4096
  );
}

type DirectoryDraft = {
  source: string;
  resetVersion: number;
  text: string;
  rejectedPaste?: boolean;
};
const noBusyGuard = () => {};

export function ClipboardDirectoryPreference({
  value,
  label,
  descriptionId,
  modified,
  resetVersion,
  onReset,
  onApply,
  useViewState = useLocalControlState,
  useBusyGuard = noBusyGuard,
}: {
  value: string;
  label: string;
  descriptionId: string;
  modified: boolean;
  resetVersion: number;
  onReset(): void;
  onApply(value: string): Promise<boolean>;
  useViewState?: SettingsControlState;
  useBusyGuard?(busy: boolean): void;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const [storedDraft, setDraft] = useViewState<DirectoryDraft | null>(
    "settings:terminalClipboardUploadDirectory:draft",
    null,
  );
  const [applying, setApplying] = useState(false);
  const [failed, setFailed] = useState(false);
  useBusyGuard(applying);

  const draft =
    storedDraft?.source === value && storedDraft.resetVersion === resetVersion ? storedDraft : null;
  useEffect(() => {
    if (storedDraft && !draft) {
      setDraft((current) => (current === storedDraft ? null : current));
    }
  }, [storedDraft, draft, setDraft]);

  const text = draft?.text ?? value;
  const dirty = text !== value;
  const invalid = Boolean(draft && (draft.rejectedPaste || !validClipboardDirectory(text)));
  const error = invalid
    ? t("settings.terminalClipboardUploadDirectoryInvalid")
    : failed && dirty
      ? t("settings.terminalClipboardUploadDirectorySaveFailed")
      : null;
  const edit = (next: string, rejectedPaste = false) => {
    setFailed(false);
    setDraft({ text: next, source: value, resetVersion, rejectedPaste });
  };
  const discard = () => {
    setDraft(null);
    setFailed(false);
  };
  const apply = async () => {
    if (!dirty || invalid || applying) return;
    setApplying(true);
    setFailed(false);
    try {
      if (await onApply(text)) setDraft((current) => (current === draft ? null : current));
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="settings-clipboard-directory">
      <div className="settings-clipboard-directory__editor">
        <Input
          value={text}
          readOnly={applying}
          aria-label={label}
          aria-describedby={error ? descriptionId + " " + errorId : descriptionId}
          aria-invalid={invalid || undefined}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          onChange={(event) => edit(event.target.value)}
          onPaste={(event) => {
            // The browser can strip line breaks from a single-line input before onChange.
            if (invalidPathCharacter.test(event.clipboardData.getData("text/plain"))) {
              event.preventDefault();
              if (!applying) edit(text, true);
            }
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              void apply();
            } else if (event.key === "Escape" && draft && !applying) {
              event.preventDefault();
              event.stopPropagation();
              discard();
            }
          }}
        />
        <Button size="sm" disabled={applying || !dirty || invalid} onClick={() => void apply()}>
          {t("common.apply")}
        </Button>
        <IconButton
          className="settings-reset"
          size="sm"
          label={t("settings.restoreOne", { name: label })}
          disabled={applying || (!modified && !dirty && !invalid)}
          onClick={() => {
            discard();
            if (modified) onReset();
          }}
        >
          <RotateCcw size={13} />
        </IconButton>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="settings-message is-error">
          <CircleAlert size={14} aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
