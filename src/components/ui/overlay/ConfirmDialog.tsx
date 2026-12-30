import { TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Dialog } from "./Dialog";
import { presentError } from "@/lib/api/errors";
import { toast } from "@/store/ui/toasts";
import type { ConfirmOptions } from "@/store/ui/dialogs";

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger,
  preformatted,
  className,
  focusCancel = false,
  alternative,
  onConfirm,
  onClose,
}: ConfirmOptions & { className?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  const run = async (action: ConfirmOptions["onConfirm"]) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await action();
      onClose();
    } catch (cause) {
      toast(presentError(cause), "error");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={title}
      closeLabel={t("common.close")}
      onClose={onClose}
      width={preformatted ? 760 : 400}
      className={className}
      dismissible={!busy}
      footer={
        <>
          <Button variant="ghost" autoFocus={focusCancel} disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          {alternative ? (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => void run(alternative.onSelect)}
            >
              {alternative.label}
            </Button>
          ) : null}
          <Button
            leading={alternative && danger ? <TriangleAlert size={14} aria-hidden /> : undefined}
            variant={danger ? "danger" : "primary"}
            autoFocus={!focusCancel}
            disabled={busy}
            onClick={() => void run(onConfirm)}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {preformatted ? (
        <pre
          className="dialog-text"
          tabIndex={0}
          style={{
            maxHeight: "55vh",
            overflow: "auto",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            fontFamily: "var(--td-mono)",
            fontSize: 12,
            lineHeight: 1.6,
          }}
        >
          {body}
        </pre>
      ) : (
        <p className="dialog-text">{body}</p>
      )}
    </Dialog>
  );
}
