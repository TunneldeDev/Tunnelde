import { CheckCircle2, CircleAlert, TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { runServerBatch, serverAddress, type ServerBatch, type ServerResult } from "./serverBatch";

function Outcome({ result, sessions }: { result?: ServerResult; sessions: number }) {
  const { t } = useTranslation();
  if (result?.state === "failed")
    return (
      <span className="server-overview__failure">
        <CircleAlert size={14} />
        <span>
          {sessions > 1 &&
            t("serverOverview.closed", { closed: result.closed, total: sessions }) + " · "}
          {result.reason}
        </span>
      </span>
    );
  if (result?.state === "success")
    return (
      <span className="server-overview__status is-connected">
        <CheckCircle2 size={13} />
        {t("serverOverview.success")}
      </span>
    );
  return (
    <span className="server-overview__status">
      {t(result ? `serverOverview.${result.state}` : "serverOverview.queued")}
    </span>
  );
}

interface Props {
  batch: ServerBatch;
  onBack: (retry?: string[]) => void;
  onClose: () => void;
}

export function BatchReview({ batch, onBack, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const controller = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<"review" | "running" | "done">("review");
  const [results, setResults] = useState(new Map<string, ServerResult>());
  const { rows, action } = batch;
  const connecting = action === "connect";
  const reviewing = phase === "review";
  const running = phase === "running";
  const total = rows.length;
  const completed = [...results.values()].filter((result) => result.state !== "running");
  const failed = completed.filter((result) => result.state === "failed").length;
  const retry = rows
    .filter((row) => results.get(row.revision)?.state !== "success")
    .map((row) => row.revision);

  async function confirm() {
    if (controller.current) return;
    controller.current = new AbortController();
    setPhase("running");
    await runServerBatch(
      batch,
      (key, result) => setResults((previous) => new Map(previous).set(key, result)),
      controller.current.signal,
    );
    setPhase("done");
  }

  return (
    <Dialog
      open
      className="server-overview"
      width={680}
      title={
        t("serverOverview.title") +
        " · " +
        t(connecting ? "terminal.connect" : "terminal.disconnect")
      }
      dismissible={!running}
      closeLabel={t(reviewing ? "common.cancel" : "common.close")}
      onClose={reviewing ? () => onBack() : onClose}
      footer={
        reviewing ? (
          <>
            <Button autoFocus onClick={() => onBack()}>
              {t("common.cancel")}
            </Button>
            <Button variant={connecting ? "primary" : "danger"} onClick={() => void confirm()}>
              {t(connecting ? "serverOverview.confirmConnect" : "serverOverview.confirmDisconnect")}{" "}
              ({total})
            </Button>
          </>
        ) : running ? (
          <Button disabled={results.size === total} onClick={() => controller.current?.abort()}>
            {t("serverOverview.stop")}
          </Button>
        ) : (
          <>
            <Button onClick={() => onBack(retry)}>{t("serverOverview.back")}</Button>
            <Button variant="primary" onClick={onClose}>
              {t("common.close")}
            </Button>
          </>
        )
      }
    >
      {reviewing ? (
        <div className="server-overview__warning">
          <TriangleAlert size={16} />
          <span>
            {t(connecting ? "serverOverview.connectWarning" : "serverOverview.disconnectWarning")}
          </span>
        </div>
      ) : (
        <div className="server-overview__summary" role="status">
          <strong>{t("serverOverview.progress", { done: completed.length, total, failed })}</strong>
          {connecting && failed > 0 && <span>{t("serverOverview.recover")}</span>}
        </div>
      )}
      <div className="server-overview__list">
        {rows.map((row) => (
          <div className="server-overview__row" key={row.revision}>
            <div className="server-overview__identity">
              <strong>{row.host.name}</strong>
              {row.group && <span>{row.group}</span>}
              {connecting ? (
                <code>{serverAddress(row)}</code>
              ) : (
                row.sessions.map((session) => (
                  <code key={session.id}>
                    {session.address} ·{" "}
                    {new Date(session.connectedAt).toLocaleString(i18n.language)}
                  </code>
                ))
              )}
            </div>
            {reviewing && !connecting && (
              <span>{t("connections.sessions", { count: row.sessions.length })}</span>
            )}
            {!reviewing && (
              <Outcome result={results.get(row.revision)} sessions={row.sessions.length} />
            )}
          </div>
        ))}
      </div>
    </Dialog>
  );
}
