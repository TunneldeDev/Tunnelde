import { MessageCircle, ChevronDown, Gauge, Pause, Play, RefreshCw, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/form/Button";
import { durationParts, transferProgress } from "@/lib/files/transferProgress";
import { transferNeedsReview } from "@/lib/files/transferRecovery";
import { cn, formatBytes } from "@/lib/text/format";
import { presentError } from "@/lib/api/errors";
import type { TransferItem } from "@/store/files/transfers";
import { PanelViewStateGroup, usePanelViewState } from "@/lib/panels/state/viewState";
import { toast } from "@/store/ui/toasts";
import { useTransferCommands } from "./transferTaskController";
import { TransferSpeedLimit } from "./TransferSpeedLimit";
import { TransferLocation } from "./TransferLocation";
import "./transferTasks.css";

export function TransferTask(props: TransferTaskProps) {
  return (
    <PanelViewStateGroup name={`transfer:${props.item.id}`}>
      <TransferTaskContent {...props} />
    </PanelViewStateGroup>
  );
}
interface TransferTaskProps {
  item: TransferItem;
  now: number;
  onResume: () => void | Promise<unknown>;
}
function TransferTaskContent({ item, now, onResume }: TransferTaskProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = usePanelViewState(
    "expanded",
    false,
    (v): v is boolean => typeof v === "boolean",
  );
  const [limitOpen, setLimitOpen] = usePanelViewState(
    "limitOpen",
    false,
    (v): v is boolean => typeof v === "boolean",
  );
  const [acting, setActing] = useState(false);
  const pendingAction = useRef(false);
  const perform = (action: () => void | Promise<unknown>) => {
    if (pendingAction.current) return;
    pendingAction.current = true;
    setActing(true);
    void Promise.resolve()
      .then(action)
      .catch((error: unknown) => toast(presentError(error), "error"))
      .finally(() => {
        pendingAction.current = false;
        setActing(false);
      });
  };
  const progress = transferProgress(item, Math.max(now, item.updatedAt));
  const actions = useTransferCommands(item.id);
  const busy = acting || item.clearing || item.cancelling || item.pausing;
  const pending = item.status === "cleanupPending";
  const name = item.retainedCreation
    ? t("sftp.retainedCreationTask", { name: item.name })
    : item.name;
  const running = item.status === "running";
  const reviewRequired = (item.status === "failed" || pending) && transferNeedsReview(item.error);
  const waiting =
    item.phase === "queued" || item.phase === "preparing" || item.phase === "waitingForChoice";
  const showRecoveryPaths = reviewRequired && !item.backupRecovery && !item.artifactRecovery;
  const state = item.clearing
    ? t("sftp.cleaningTransfer")
    : reviewRequired
      ? t("sftp.reviewTransfer")
      : pending
        ? t("sftp.cleanupPending")
        : running
          ? item.pausing
            ? t("sftp.pausingTransfer")
            : item.cancelling
              ? t("sftp.cancelling")
              : item.phase === "queued"
                ? t("sftp.queuedTransfer")
                : item.phase === "waitingForChoice"
                  ? t("sftp.linkWaiting")
                  : item.phase === "preparing"
                    ? t("sftp.preparingTransfer")
                    : item.phase === "cleaning"
                      ? t("sftp.cleaningTransfer")
                      : item.phase === "verifying"
                        ? t("sftp.verifyingTransfer")
                        : progress.percent === null
                          ? t("sftp.preparingTransfer")
                          : `${Math.floor(progress.percent)}%`
          : t(
              item.status === "done"
                ? "sftp.done"
                : item.status === "paused"
                  ? "sftp.paused"
                  : item.status === "cancelled"
                    ? "sftp.cancelled"
                    : "sftp.failed",
            );
  const elapsed = (seconds: number) => {
    const parts = durationParts(seconds);
    return t(
      parts.hours
        ? "sftp.durationHours"
        : parts.minutes
          ? "sftp.durationMinutes"
          : "sftp.durationSeconds",
      parts,
    );
  };
  return (
    <article
      className={cn("transfer-task", `is-${item.status}`, reviewRequired && "needs-review")}
      aria-label={name}
    >
      <div className="transfer-task__row">
        <button
          type="button"
          className="transfer-task__toggle"
          title={name}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown size={12} className={expanded ? "is-expanded" : undefined} />
          <span>{name}</span>
        </button>
        <span className="transfer-task__state">{state}</span>
        {!!item.skippedLinks?.length && (
          <span title={item.skippedLinks.join("\n")}>
            {t("sftp.linkSkippedCount", { count: item.skippedLinks.length })}
          </span>
        )}
        <span className="transfer__actions">
          {item.phase === "waitingForChoice" && (
            <IconButton
              label={t("sftp.linkReview")}
              size="sm"
              onClick={() => {
                perform(() => actions.reviewLinks?.());
              }}
            >
              <MessageCircle size={12} />
            </IconButton>
          )}
          {running ? (
            <>
              <IconButton
                label={t("sftp.taskSpeedLimit")}
                size="sm"
                active={limitOpen || Boolean(item.speedLimitKib)}
                aria-expanded={limitOpen}
                disabled={busy}
                onClick={() => {
                  setExpanded(true);
                  setLimitOpen(!limitOpen);
                }}
              >
                <Gauge size={13} />
              </IconButton>
              {item.durable && !item.pluginId ? (
                <IconButton
                  label={t("sftp.pauseTransfer")}
                  size="sm"
                  disabled={busy}
                  onClick={() => perform(actions.pause)}
                >
                  <Pause size={13} />
                </IconButton>
              ) : null}
              <IconButton
                label={t("sftp.cancelTransfer")}
                size="sm"
                disabled={busy}
                onClick={() => perform(actions.cancel)}
              >
                <X size={13} />
              </IconButton>
            </>
          ) : (
            <>
              {item.durable &&
              !item.pluginId &&
              !reviewRequired &&
              ["paused", "failed"].includes(item.status) ? (
                <IconButton
                  label={t("sftp.resumeTransfer")}
                  size="sm"
                  disabled={busy}
                  onClick={() => perform(onResume)}
                >
                  <Play size={13} />
                </IconButton>
              ) : null}
              <IconButton
                label={t(pending ? "sftp.retryCleanup" : "sftp.clearTransfer")}
                size="sm"
                disabled={busy}
                onClick={() => perform(pending && !reviewRequired ? onResume : actions.clear)}
              >
                {pending ? <RefreshCw size={13} /> : <Trash2 size={13} />}
              </IconButton>
            </>
          )}
        </span>
      </div>
      {!item.retainedCreation ? (
        <>
          <span
            className={cn("transfer__meter", progress.percent === null && "is-indeterminate")}
            role="progressbar"
            aria-label={item.name}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent === null ? undefined : Math.floor(progress.percent)}
            aria-valuetext={state}
          >
            <span style={{ width: progress.percent === null ? "25%" : `${progress.percent}%` }} />
          </span>
          <div className="transfer-task__summary">
            <span>
              {formatBytes(progress.transferred)}
              {progress.total !== null ? ` / ${formatBytes(progress.total)}` : ""}
            </span>
            {running && !waiting ? (
              <span>
                {progress.speed === null
                  ? t("sftp.calculatingSpeed")
                  : t("sftp.transferSpeed", { value: formatBytes(progress.speed) })}
              </span>
            ) : null}
            {running && !waiting && progress.averageSpeed !== null ? (
              <span>{t("sftp.averageSpeed", { value: formatBytes(progress.averageSpeed) })}</span>
            ) : null}
            {running && !waiting && progress.averageEta !== null && progress.remaining !== 0 ? (
              <span>{t("sftp.averageRemainingTime", { value: elapsed(progress.averageEta) })}</span>
            ) : null}
            {running && !waiting && progress.eta !== null && progress.remaining !== 0 ? (
              <span>{t("sftp.remainingTime", { value: elapsed(progress.eta) })}</span>
            ) : null}
          </div>
        </>
      ) : null}
      {pending && !item.backupRecovery && !item.artifactRecovery ? (
        <p className="transfer-task__notice">{t("sftp.cleanupPendingHint")}</p>
      ) : null}
      {item.error ? (
        <p className="transfer-task__error">
          {item.retainedCreation && item.error === "sftp.transferArtifactUnrecognized"
            ? t("sftp.retainedCreationChanged")
            : presentError({ code: "ssh", message: item.error })}
        </p>
      ) : null}
      {item.backupRecovery ? (
        <div className="transfer-task__details transfer-task__recovery">
          <p>{t("sftp.backupLastKnownHint")}</p>
          <TransferLocation
            item={item}
            side="to"
            location="backup"
            path={item.backupRecovery.backup}
            label={t("sftp.backupPath")}
            inspect
          />
          <TransferLocation
            item={item}
            side="to"
            location="backupDestination"
            path={item.backupRecovery.destination}
            label={t("sftp.backupDestination")}
            inspect
          />
        </div>
      ) : null}
      {item.artifactRecovery ? (
        <div className="transfer-task__details transfer-task__recovery">
          <TransferLocation
            item={item}
            side="to"
            location="artifact"
            path={item.artifactRecovery}
            label={t(
              item.retainedCreation ? "sftp.retainedCreationPath" : "sftp.transferArtifactPath",
            )}
            inspect
          />
        </div>
      ) : null}
      {showRecoveryPaths ? (
        <div className="transfer-task__details transfer-task__recovery">
          <TransferPaths item={item} inspect />
        </div>
      ) : null}
      {expanded ? (
        <div className="transfer-task__details">
          {item.pluginId ? <p>{t("sftp.pluginTransferOwner", { id: item.pluginId })}</p> : null}
          {!showRecoveryPaths ? <TransferPaths item={item} /> : null}
          {!item.retainedCreation && progress.remaining !== null ? (
            <p>{t("sftp.remainingBytes", { value: formatBytes(progress.remaining) })}</p>
          ) : null}
          {item.speedLimitKib ? (
            <p>{t("sftp.taskSpeedLimitValue", { value: item.speedLimitKib })}</p>
          ) : null}
          {running && limitOpen ? (
            <TransferSpeedLimit
              id={item.id}
              value={item.speedLimitKib ?? 0}
              onClose={() => setLimitOpen(false)}
            />
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function TransferPaths({ item, inspect = false }: { item: TransferItem; inspect?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      {item.fromPath ? (
        <TransferLocation
          item={item}
          side="from"
          path={item.fromPath}
          label={t("sftp.transferFrom")}
          inspect={inspect}
        />
      ) : null}
      {item.toPath ? (
        <TransferLocation
          item={item}
          side="to"
          path={item.toPath}
          label={t("sftp.transferTo")}
          inspect={inspect}
        />
      ) : null}
    </>
  );
}
