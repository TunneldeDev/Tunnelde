import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { Button } from "@/components/ui/form/Button";
import { SwitchRow } from "@/components/ui/form/Switch";
import {
  transferLinksApi,
  transferApi,
  type TransferLinkAction,
  type TransferLinkQuestion,
} from "@/lib/api/transfers";
import { nativeEvents } from "@/lib/events/native";
import { isTauri } from "@/lib/api/ipc";
import { presentError } from "@/lib/api/errors";
import { toast } from "@/store/ui/toasts";

/** The main host owns a single serial question queue across all file windows. */
export function TransferLinkDialog() {
  const [questions, setQuestions] = useState<TransferLinkQuestion[]>([]);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    const abort = new AbortController();
    let loading = false;
    const refresh = async () => {
      if (loading || abort.signal.aborted) return;
      loading = true;
      try {
        const rows = await transferLinksApi.questions();
        if (!abort.signal.aborted) setQuestions(rows);
      } catch (error) {
        if (!abort.signal.aborted) toast(presentError(error), "error");
      } finally {
        loading = false;
      }
    };
    void nativeEvents.on("sftp://link-choice", refresh, abort.signal).catch((error: unknown) => {
      if (!abort.signal.aborted) toast(presentError(error), "error");
    });
    void nativeEvents
      .on(
        "sftp://link-review",
        () => {
          setDismissed(null);
          void refresh();
        },
        abort.signal,
      )
      .catch((error: unknown) => {
        if (!abort.signal.aborted) toast(presentError(error), "error");
      });
    void refresh();
    // Recover a missed event after suspension or during initial subscription.
    const timer = window.setInterval(() => {
      void refresh();
    }, 2000);
    return () => {
      abort.abort();
      window.clearInterval(timer);
    };
  }, []);
  const question = questions[0];
  if (!question || question.id === dismissed) return null;
  return (
    <LinkQuestion
      key={question.id}
      question={question}
      onClose={() => setDismissed(question.id)}
      onDecided={() => setQuestions((rows) => rows.filter((row) => row.id !== question.id))}
    />
  );
}

function LinkQuestion({
  question,
  onClose,
  onDecided,
}: {
  question: TransferLinkQuestion;
  onClose: () => void;
  onDecided: () => void;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function decide(action: TransferLinkAction) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await transferLinksApi.decide(question.taskId, question.id, action, all);
      onDecided();
    } catch (cause) {
      setError(presentError(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      title={t("sftp.linkTitle")}
      closeLabel={t("common.close")}
      onClose={onClose}
      footer={
        <>
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void transferApi
                .pause(question.taskId)
                .then(onClose)
                .catch((cause: unknown) => setError(presentError(cause)))
                .finally(() => setBusy(false));
            }}
          >
            {t("sftp.pauseTransfer")}
          </Button>
          <Button
            disabled={busy}
            variant="danger"
            onClick={() => {
              setBusy(true);
              import("@/lib/api/ipc")
                .then(({ api }) => api.transferCancel(question.taskId))
                .then(onDecided)
                .catch((cause: unknown) => setError(presentError(cause)))
                .finally(() => setBusy(false));
            }}
          >
            {t("sftp.linkCancel")}
          </Button>
        </>
      }
    >
      <p>{t("sftp.linkPromptBody")}</p>
      <dl className="transfer-link-paths">
        <dt>{t("sftp.linkPath")}</dt>
        <dd>{question.path}</dd>
        <dt>{t("sftp.linkTarget")}</dt>
        <dd>{question.target}</dd>
        {question.resolved && (
          <>
            <dt>{t("sftp.linkResolved")}</dt>
            <dd>{question.resolved}</dd>
          </>
        )}
      </dl>
      {question.error && <p role="alert">{presentError(question.error)}</p>}
      <div className="transfer-link-actions">
        {(["preserve", "follow", "skip"] as const).map((action) => (
          <Button
            key={action}
            disabled={busy || question.unavailable.includes(action)}
            onClick={() => {
              void decide(action);
            }}
          >
            {t(
              action === "preserve"
                ? "sftp.linkPreserve"
                : action === "follow"
                  ? "sftp.linkFollow"
                  : "sftp.linkSkip",
            )}
          </Button>
        ))}
      </div>
      <SwitchRow checked={all} onChange={setAll} label={t("sftp.linkApplyAll")} disabled={busy} />
      {error && <p role="alert">{error}</p>}
    </Dialog>
  );
}
