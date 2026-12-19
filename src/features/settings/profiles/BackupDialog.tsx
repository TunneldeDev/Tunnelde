import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import { Select } from "@/components/ui/form/Select";
import { Dialog } from "@/components/ui/overlay/Dialog";
import type { BackupRequest, BackupReview, BackupScope } from "@/lib/api/backup";
import type { SettingsProfilesServices } from "../components/SettingsProfilesView";
import "./backupDialog.css";

const failures = [
  "invalid",
  "passwordRule",
  "conflict",
  "noEtag",
  "denied",
  "network",
  "uncertain",
  "invalidBackup",
  "tooLarge",
  "empty",
  "busy",
  "failed",
] as const;
function failureKey(error: unknown) {
  const message = error && typeof error === "object" && "message" in error ? error.message : null;
  return failures.find((reason) => message === `backup.${reason}`) ?? "failed";
}

type Action = BackupRequest["action"]["kind"];

interface Props {
  services: SettingsProfilesServices;
  disabled: boolean;
  hasDraft: boolean;
  onApplied(): void;
  onClose(): void;
}

// Everything in this dialog is ephemeral, including the review and all field drafts.
export function BackupDialog({ services, disabled, hasDraft, onApplied, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [scope, setScope] = useState<BackupScope>("settings");
  const [s3, setS3] = useState(false);
  const [url, setUrl] = useState("");
  const [region, setRegion] = useState("us-east-1");
  const [user, setUser] = useState("");
  const [secret, setSecret] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [review, setReview] = useState<BackupReview | null>(null);
  const [confirm, setConfirm] = useState<"restore" | "replace" | null>(null);
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<ReturnType<typeof failureKey> | null>(null);
  const message = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error || confirm) message.current?.focus();
  }, [error, confirm]);
  const busy = pending !== null;
  const locked = disabled || busy;
  const hosts = scope === "hosts";
  const clearReview = () => {
    setError(null);
    setConfirm(null);
    setReview(null);
    setRepeat("");
  };
  const run = async (kind: Action) => {
    if (locked || (kind !== "review" && !review)) return;
    const current = services.readCurrent();
    if (current.saving || current.busy) return;
    setPending(kind);
    setError(null);
    try {
      const result = await services.backup({
        scope,
        url,
        credentials: s3
          ? { provider: "s3", region, access: user, secret }
          : { provider: "webdav", username: user, password: secret },
        passphrase: password,
        action: kind === "review" ? { kind } : { kind, token: review!.token },
      });
      if (result.kind === "review") {
        setReview(result);
        return;
      }
      if (result.kind === "hostPreview") {
        await services.reviewHosts(result.token);
      } else {
        if (result.kind === "restored") {
          onApplied();
          void services.refresh();
        }
        services.notify(
          t(result.kind === "restored" ? "profiles.applied" : "backup.uploaded"),
          "success",
        );
      }
      onClose();
    } catch (failure) {
      clearReview();
      setError(failureKey(failure));
    } finally {
      setPending(null);
    }
  };
  const field = (
    key: "url" | "region" | "access" | "secret" | "user" | "password" | "passphrase" | "repeat",
    value: string,
    change: (next: string) => void,
    mask = false,
  ) => {
    const Control = mask ? PasswordInput : Input;
    return (
      <Field
        label={t(`backup.${key}`)}
        htmlFor={id + key}
        className={key === "url" ? "backup-wide" : undefined}
      >
        <Control
          key={key}
          id={id + key}
          disabled={busy}
          value={value}
          autoComplete={mask ? "new-password" : "off"}
          spellCheck={false}
          placeholder={
            key === "url"
              ? (s3 ? "https://bucket.s3.us-east-1.amazonaws.com/" : "https://dav.example.com/") +
                scope +
                ".tdb"
              : undefined
          }
          onChange={(event) => {
            if (key !== "repeat") clearReview();
            if (key === "url") setSecret("");
            change(event.target.value);
          }}
        />
      </Field>
    );
  };
  const notice = (text: string) => (
    <div role="alert" className="backup-warning">
      <AlertTriangle size={16} />
      <span>{text}</span>
    </div>
  );
  const mismatch = repeat !== password;
  const upload = review?.backupAt ? "replace" : "create";
  const canUpload =
    review?.localHosts !== 0 && (upload === "create" ? !mismatch : review?.canReplace);
  return (
    <Dialog
      open
      width={580}
      className="backup-dialog"
      title={t("backup.title")}
      closeLabel={t("common.close")}
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          {busy && (
            <div role="status" className="backup-progress">
              <progress />
              {t(
                pending === "review"
                  ? "backup.checking"
                  : pending === "restore"
                    ? "backup.restoring"
                    : "backup.uploading",
              )}
            </div>
          )}
          <Button disabled={busy} variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          {busy ? null : review ? (
            <>
              <Button disabled={busy} onClick={clearReview}>
                {t("common.edit")}
              </Button>
              {!confirm && (
                <>
                  {review.backupAt && (
                    <Button
                      leading={<ArrowDownToLine size={14} />}
                      disabled={locked}
                      onClick={() => (hosts ? void run("restore") : setConfirm("restore"))}
                    >
                      {t(hosts ? "backup.previewHosts" : "backup.restore")}
                    </Button>
                  )}
                  <Button
                    leading={<ArrowUpFromLine size={14} />}
                    disabled={locked || !canUpload}
                    variant="primary"
                    onClick={() =>
                      upload === "create" ? void run("create") : setConfirm("replace")
                    }
                  >
                    {t(upload === "create" ? "backup.create" : "backup.replace")}
                  </Button>
                </>
              )}
            </>
          ) : (
            <Button
              variant="primary"
              disabled={
                locked ||
                !url.trim() ||
                !user.trim() ||
                !secret ||
                !password ||
                (s3 && !region.trim())
              }
              onClick={() => void run("review")}
            >
              {t("backup.review")}
            </Button>
          )}
        </>
      }
    >
      <div className="backup-body" aria-busy={busy}>
        {review ? (
          <>
            <strong>
              {s3 ? "S3" : "WebDAV"} · {t(hosts ? "backup.hosts" : "backup.settings")}
            </strong>
            <bdi className="backup-url">{url}</bdi>
          </>
        ) : (
          <div className="backup-grid">
            <Field label={t("backup.scope")} htmlFor={id + "scope"}>
              <Select
                id={id + "scope"}
                label={t("backup.scope")}
                value={scope}
                disabled={busy}
                options={[
                  { value: "settings", label: t("backup.settings") },
                  { value: "hosts", label: t("backup.hosts") },
                ]}
                onChange={(value) => {
                  clearReview();
                  setScope(value === "hosts" ? "hosts" : "settings");
                  setUrl("");
                  setSecret("");
                }}
              />
            </Field>
            <Field label={t("backup.provider")} htmlFor={id + "provider"}>
              <Select
                id={id + "provider"}
                label={t("backup.provider")}
                value={s3 ? "s3" : "webdav"}
                disabled={busy}
                options={[
                  { value: "webdav", label: "WebDAV" },
                  { value: "s3", label: "S3" },
                ]}
                onChange={(value) => {
                  clearReview();
                  setS3(value === "s3");
                  setUrl("");
                  setUser("");
                  setSecret("");
                }}
              />
            </Field>
          </div>
        )}
        <p>{t(hosts ? "backup.hostScope" : "profiles.scope")}</p>
        {!review ? (
          <>
            <div className="backup-grid">
              {field("url", url, setUrl)}
              {field(s3 ? "access" : "user", user, setUser)}
              {field(s3 ? "secret" : "password", secret, setSecret, true)}
              {s3 && field("region", region, setRegion)}
              {field("passphrase", password, setPassword, true)}
            </div>
            <p>{t("backup.passwordRule")}</p>
          </>
        ) : (
          <>
            {hosts && (
              <p>
                {t("backup.counts", { local: review.localHosts, remote: review.remoteHosts ?? 0 })}
              </p>
            )}
            {review.backupAt ? (
              <>
                <strong>
                  {t("backup.date", {
                    date: new Date(review.backupAt).toLocaleString(i18n.language),
                  })}
                </strong>
                {!hosts && (
                  <p>
                    {t("profiles.changeCount", { count: review.changed.length })}{" "}
                    {review.changed.join(", ")}
                  </p>
                )}
                {!review.canReplace && notice(t("backup.noEtag"))}
              </>
            ) : review.localHosts !== 0 ? (
              <>
                <p>{t("backup.missing")}</p>
                {field("repeat", repeat, setRepeat, true)}
                {repeat && mismatch && notice(t("backup.mismatch"))}
              </>
            ) : null}
            {review.localHosts === 0 && notice(t("backup.empty"))}
            {confirm && (
              <div className="backup-confirm" tabIndex={-1} ref={message}>
                {notice(
                  confirm === "replace"
                    ? t("backup.replaceHint")
                    : t("backup.restoreHint") + (hasDraft ? " " + t("profiles.discardDraft") : ""),
                )}
                <Button variant="danger" disabled={locked} onClick={() => void run(confirm)}>
                  {t(confirm === "replace" ? "backup.replace" : "backup.restore")}
                </Button>
              </div>
            )}
          </>
        )}
        {error && (
          <div tabIndex={-1} ref={message}>
            {notice(t(`backup.${error}`))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
