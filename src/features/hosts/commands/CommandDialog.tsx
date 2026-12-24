import { CheckCircle2, CircleAlert, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Textarea } from "@/components/ui/form/Field";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { serverAddress, type ServerRow } from "../overview/serverBatch";
import {
  maxHosts,
  prepareCommands,
  runCommands,
  validCommand,
  type CommandResult,
  type CommandTarget,
} from "./commandBatch";
import "./commandDialog.css";

function Result({ result }: { result?: CommandResult }) {
  const { t } = useTranslation();
  const { output, state = "queued", signal, exitCode, reason, retryStop } = result ?? {};
  const failed = state === "failed";
  const success = state === "success";
  return (
    <>
      <span
        className={
          failed || reason
            ? "server-overview__failure"
            : "server-overview__status" + (success ? " is-connected" : "")
        }
      >
        {failed || reason ? <CircleAlert size={14} /> : success && <CheckCircle2 size={14} />}
        <span>
          {failed ? t("batchCommand.failed") : t(`serverOverview.${state}`)}
          {reason && " · " + reason}
          {signal && " · " + signal}
          {exitCode != null && " · " + t("batchCommand.exit", { code: exitCode })}
          {failed && !reason && !signal && exitCode == null && " · " + t("batchCommand.unknown")}
        </span>
      </span>
      {retryStop && <Button onClick={retryStop}>{t("common.retry")}</Button>}
      {output?.stdout && <pre aria-label={t("batchCommand.stdout")}>{output.stdout}</pre>}
      {output?.stderr && (
        <pre className="command-dialog__stderr" aria-label={t("batchCommand.stderr")}>
          <strong>{t("batchCommand.stderr")}</strong>
          {"\n"}
          {output.stderr}
        </pre>
      )}
      {output?.truncated && (
        <span className="server-overview__warning">
          <TriangleAlert size={14} />
          {t("batchCommand.truncated")}
        </span>
      )}
    </>
  );
}

interface Props {
  rows: ServerRow[];
  initialCommand: string;
  onBack: (result: { draft: string } | { retry: string[] }) => void;
  onClose: () => void;
}
type Phase = "edit" | "preparing" | "review" | "running" | "stopping" | "done";

export function CommandDialog({ rows, initialCommand, onBack, onClose }: Props) {
  const { t } = useTranslation();
  const [command, setCommand] = useState(initialCommand);
  const [phase, setPhase] = useState<Phase>("edit");
  const [targets, setTargets] = useState<CommandTarget[]>([]);
  const [results, setResults] = useState(new Map<string, CommandResult>());
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const editing = phase === "edit";
  const preparing = phase === "preparing";
  const reviewing = phase === "review";
  const busy = phase === "running" || phase === "stopping";
  const failed = rows.filter((row) => results.get(row.revision)?.state === "failed");
  const retryable = rows.filter((row) => {
    const state = results.get(row.revision)?.state;
    return state === "failed" || state === "stopped";
  });
  const completed = [...results.values()].filter((result) => result.state !== "running").length;
  const ready = targets.filter((target) => "review" in target).length;
  const invalid =
    rows.length > maxHosts
      ? t("batchCommand.limit", { max: maxHosts })
      : command && !validCommand(command)
        ? t("batchCommand.invalid")
        : null;

  async function review() {
    if (controller.current || invalid || !command) return;
    const attempt = new AbortController();
    controller.current = attempt;
    setPhase("preparing");
    const next = await prepareCommands(editing ? rows : retryable, attempt.signal);
    if (attempt.signal.aborted) return;
    controller.current = null;
    setTargets(next);
    setPhase("review");
  }

  function cancelReview() {
    controller.current?.abort();
    controller.current = null;
    setTargets([]);
    setPhase(results.size ? "done" : "edit");
  }

  async function confirm() {
    if (controller.current || !reviewing || !ready) return;
    const attempt = new AbortController();
    controller.current = attempt;
    setPhase("running");
    setResults((previous) => {
      const next = new Map(previous);
      for (const { row } of targets) next.delete(row.revision);
      return next;
    });
    await runCommands(targets, command, attempt.signal, (key, result) =>
      setResults((previous) => new Map(previous).set(key, result)),
    );
    controller.current = null;
    setPhase("done");
  }

  const returnToSelection = () => onBack({ draft: command });
  const back = reviewing || preparing ? cancelReview : editing ? returnToSelection : onClose;
  const visible = reviewing ? targets.map(({ row }) => row) : rows;
  return (
    <Dialog
      open
      className="server-overview command-dialog"
      width={760}
      title={t("batchCommand.title")}
      dismissible={!busy}
      closeLabel={t(editing || reviewing || preparing ? "common.cancel" : "common.close")}
      onClose={back}
      footer={
        editing ? (
          <>
            <Button onClick={returnToSelection}>{t("serverOverview.back")}</Button>
            <Button
              variant="primary"
              disabled={!command || !!invalid}
              onClick={() => void review()}
            >
              {t("batchCommand.review")} ({rows.length})
            </Button>
          </>
        ) : preparing || reviewing ? (
          <>
            <Button key="cancel" autoFocus onClick={cancelReview}>
              {t("common.cancel")}
            </Button>
            {reviewing && (
              <Button variant="danger" disabled={!ready} onClick={() => void confirm()}>
                {t("batchCommand.confirm")} ({ready})
              </Button>
            )}
          </>
        ) : busy ? (
          <Button
            disabled={phase === "stopping"}
            onClick={() => {
              setPhase("stopping");
              controller.current?.abort();
            }}
          >
            {t(phase === "stopping" ? "batchCommand.stopping" : "batchCommand.stop")}
          </Button>
        ) : (
          <>
            <Button onClick={() => onBack({ retry: retryable.map((row) => row.revision) })}>
              {t("serverOverview.back")}
            </Button>
            {retryable.length > 0 && (
              <Button variant="secondary" onClick={() => void review()}>
                {t("batchCommand.retryIncomplete")} ({retryable.length})
              </Button>
            )}
            <Button variant="primary" onClick={onClose}>
              {t("common.close")}
            </Button>
          </>
        )
      }
    >
      {editing ? (
        <Field htmlFor="batch-command" label={t("processes.command")} error={invalid}>
          <Textarea
            id="batch-command"
            autoFocus
            rows={4}
            spellCheck={false}
            autoComplete="off"
            value={command}
            onChange={(event) => setCommand(event.target.value)}
          />
        </Field>
      ) : (
        <pre className="command-dialog__command" aria-label={t("processes.command")}>
          {command}
        </pre>
      )}
      {preparing && <span role="status">{t("common.loading")}</span>}
      {(editing || preparing || reviewing) && (
        <div className="server-overview__summary">{t("batchCommand.preview")}</div>
      )}
      {reviewing && (
        <div className="server-overview__warning">
          <TriangleAlert size={16} />
          <span>{t("batchCommand.warning")}</span>
        </div>
      )}
      {(busy || phase === "done") && (
        <div className="server-overview__summary" role="status">
          <strong>
            {t("serverOverview.progress", {
              done: completed,
              total: rows.length,
              failed: failed.length,
            })}
          </strong>
          <span>{t("batchCommand.stopHint")}</span>
          {failed.length > 0 && <span>{t("serverOverview.recover")}</span>}
        </div>
      )}
      <div className="command-dialog__targets">
        <strong className="command-dialog__targets-title">
          {t("batchCommand.targets", { count: visible.length })}
        </strong>
        {visible.map((row, index) => {
          const target = reviewing ? targets[index] : undefined;
          return (
            <section className="command-dialog__row" key={row.revision} aria-label={row.host.name}>
              <div className="server-overview__identity">
                <strong>{row.host.name}</strong>
                {row.group && <span>{row.group}</span>}
                <code>{serverAddress(row)}</code>
                {target && "jumpHosts" in target && target.jumpHosts.length > 0 && (
                  <code>
                    {t("batchCommand.via", {
                      route: target.jumpHosts.map((host) => serverAddress({ host })).join(" → "),
                    })}
                  </code>
                )}
              </div>
              {target && "error" in target && (
                <span className="server-overview__failure">
                  <CircleAlert size={14} />
                  {t("batchCommand.skipped")} · {target.error}
                </span>
              )}
              {(busy || phase === "done") && <Result result={results.get(row.revision)} />}
            </section>
          );
        })}
      </div>
    </Dialog>
  );
}
