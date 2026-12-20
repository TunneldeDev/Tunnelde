import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { History, Undo2, Redo2 } from "lucide-react";
import { Button, IconButton } from "@/components/ui/form/Button";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { presentError } from "@/lib/api/errors";
import type { FsSource } from "@/lib/api/types";
import type { FileSystem } from "@/lib/files/fs";
import type { FileHistoryEntry } from "@/lib/files/history";
import "./file-history.css";

export function FileHistoryButton({
  fs,
  source,
  refresh,
  disabled,
}: {
  fs: Pick<FileSystem, "history" | "undo" | "forget">;
  source: FsSource;
  refresh: () => Promise<void>;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [forgetRequested, setForgetRequested] = useState(false);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<FileHistoryEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const pending = useRef(false);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const load = async () => {
    if (disabled || pending.current) return;
    pending.current = true;
    const current = ++generation.current;
    setBusy(true);
    setForgetRequested(false);
    setError(null);
    try {
      const history = await fs.history(source);
      if (generation.current === current) setRows(history);
    } catch (cause) {
      if (generation.current === current) setError(presentError(cause));
    } finally {
      if (generation.current === current) setBusy(false);
      pending.current = false;
    }
  };
  const undoEntry = rows.find((row) => row.canUndo ?? (!row.pending && row.applied !== false));
  const redoEntry = rows.find((row) => row.canRedo);
  const undo = async (forget = false, redo = false) => {
    const head = forget ? rows[0] : redo ? redoEntry : undoEntry;
    if (disabled || !head || (!forget && head.pending) || pending.current) return;
    pending.current = true;
    const current = ++generation.current;
    setBusy(true);
    setError(null);
    try {
      if (forget) await fs.forget(source, head.id);
      else if (redo) await fs.undo(source, head.id, true);
      else await fs.undo(source, head.id);
      setForgetRequested(false);
    } catch (cause) {
      if (generation.current === current) setError(presentError(cause));
    } finally {
      // A multi-step undo may stop at a conflict after earlier steps succeeded.
      await refresh().catch(() => undefined);
      try {
        const history = await fs.history(source);
        if (generation.current === current) setRows(history);
      } catch (cause) {
        if (generation.current === current) setError(presentError(cause));
      }
      if (generation.current === current) setBusy(false);
      pending.current = false;
    }
  };
  return (
    <>
      <IconButton
        label={t("sftp.fileHistory")}
        size="sm"
        disabled={disabled}
        onClick={() => {
          setOpen(true);
          void load();
        }}
      >
        <History size={13} />
      </IconButton>
      <Dialog
        open={open}
        className="file-history-dialog"
        title={t("sftp.fileHistory")}
        closeLabel={t("common.close")}
        onClose={() => {
          setOpen(false);
          setForgetRequested(false);
        }}
        dismissible={!busy}
        width={600}
        footer={
          <>
            <Button disabled={busy} onClick={() => void load()}>
              {t("sftp.refresh")}
            </Button>
            <Button
              disabled={disabled || busy || !rows.length || rows[0]?.pending}
              onClick={() => {
                if (forgetRequested) void undo(true);
                else setForgetRequested(true);
              }}
            >
              {t(forgetRequested ? "sftp.confirmForgetFileHistory" : "sftp.forgetFileHistory")}
            </Button>
            <Button
              variant="primary"
              disabled={disabled || busy || !undoEntry || !!undoEntry.forgetting}
              leading={<Undo2 size={14} />}
              onClick={() => void undo()}
            >
              {t("sftp.undoFileOperation")}
            </Button>
            <Button
              disabled={disabled || busy || !redoEntry}
              leading={<Redo2 size={14} />}
              onClick={() => void undo(false, true)}
            >
              {t("editor.redo")}
            </Button>
          </>
        }
      >
        <p>{t("sftp.fileHistoryHint")}</p>
        {forgetRequested && <p role="alert">{t("sftp.forgetFileHistoryHint")}</p>}
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">{t("common.loading")}</p>}
        {!busy && !rows.length && <p>{t("sftp.fileHistoryEmpty")}</p>}
        <ol className="file-history-list">
          {rows.map((row) => (
            <li key={row.id}>
              <strong>{t(row.kind === "delete" ? "common.delete" : "sftp.move")}</strong>
              <span>{row.original}</span>
              <span>{row.current}</span>
              {row.steps.map((step, index) => (
                <span key={index}>
                  {row.pending && row.undoing ? step.to : step.from} →{" "}
                  {row.pending && row.undoing ? step.from : step.to}
                </span>
              ))}
              {(row.pending || row.forgetting) && <p role="status">{t("sftp.historyUncertain")}</p>}
            </li>
          ))}
        </ol>
      </Dialog>
    </>
  );
}
