import { Button } from "@/components/ui/form/Button";
import { presentError } from "@/lib/api/errors";
import { nativeEvents } from "@/lib/events/native";
import type { MountOperation, MountSnapshot } from "@/lib/extensions/contracts/mounts/runtime";
import "@/features/plugins/mounts/sharedMounts.css";
import { FolderOpen, Pencil, Play, Plus, RotateCw, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LegacyMountRow } from "./LegacyMountRow";
import { SharedMountDraftForm, type MountDraft } from "./SharedMountDraftForm";

type Call = <T>(method: string, params?: object) => Promise<T>;
interface LegacyMount {
  mount: { id: string; remotePath: string; mountPoint: string };
}
const active = (operation: MountOperation) => ["pending", "running"].includes(operation.phase);

function useMountActions() {
  const pending = useRef(false);
  const refresh = useRef<() => void>(() => {});
  const setRefresh = useCallback((read: () => void) => {
    refresh.current = read;
  }, []);
  const requestRefresh = useCallback(() => refresh.current(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      if (pending.current) return;
      pending.current = true;
      setBusy(true);
      setError("");
      try {
        await action();
      } catch (cause) {
        setError(presentError(cause));
      } finally {
        pending.current = false;
        setBusy(false);
        requestRefresh();
      }
    },
    [requestRefresh],
  );
  return { busy, error, setError, setRefresh, requestRefresh, run };
}

export function SharedMountPanel({
  hostId,
  call,
  confirm,
  write,
  visible,
}: {
  hostId: string;
  call: Call;
  confirm: (
    options: { title: string; body: string; confirmLabel: string; danger?: boolean },
    action: () => void,
  ) => void;
  write: boolean;
  visible: boolean;
}) {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState<MountSnapshot>();
  const [operation, setOperation] = useState<MountOperation>();
  const [draft, setDraft] = useState<MountDraft>();
  const [legacy, setLegacy] = useState<LegacyMount[]>([]);
  const [dependency, setDependency] = useState<boolean>();
  const { busy, error, setError, setRefresh, requestRefresh, run } = useMountActions();
  const [time, setTime] = useState(Date.now);
  const operationId = operation && active(operation) ? operation.id : undefined;

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    let reading = false;
    let dirty = false;
    const read = async () => {
      dirty = true;
      if (reading || controller.signal.aborted) return;
      reading = true;
      try {
        while (dirty && !controller.signal.aborted) {
          dirty = false;
          const [next, old, progress] = await Promise.all([
            call<MountSnapshot>("mounts.rules.snapshot", { hostId }),
            call<{ items: LegacyMount[] }>("mounts.legacy.list", { hostId }),
            operationId
              ? call<MountOperation>("mounts.operations.get", { id: operationId })
              : undefined,
          ]);
          if (controller.signal.aborted) return;
          setSnapshot(next);
          setLegacy(old.items);
          if (progress) setOperation(progress);
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(presentError(cause));
      } finally {
        reading = false;
      }
    };
    setRefresh(() => void read());
    void Promise.all([
      nativeEvents.on("mounts://changed", () => void read(), controller.signal),
      nativeEvents.on(
        "mounts://operation-changed",
        ({ id }) => {
          if (id === operationId) void read();
        },
        controller.signal,
      ),
    ]).then(read, (cause: unknown) => {
      if (!controller.signal.aborted) setError(presentError(cause));
      void read();
    });
    void call<{ available: boolean }>("mounts.dependencies.get").then(
      (result) => {
        if (!controller.signal.aborted) setDependency(result.available);
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setError(presentError(cause));
      },
    );
    return () => {
      controller.abort();
      setRefresh(() => {});
    };
  }, [call, hostId, operationId, visible, setRefresh, setError]);

  const retrying = snapshot?.connections.some((c) => c.phase === "retrying") ?? false;
  useEffect(() => {
    if (!retrying || !visible) return;
    const timer = setInterval(() => setTime(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [retrying, visible]);

  const mutate = (method: string, params: object = {}, receipt = true) =>
    void run(async () => {
      if (receipt) setOperation(await call<MountOperation>(method, params));
      else await call(method, params);
    });
  const confirmShared = (
    key: `mounts.shared.${"removeRule" | "removeGroup" | "migrate"}`,
    action: () => void,
    danger = false,
  ) =>
    confirm(
      {
        title: t(key),
        body: t(`${key}Confirm`),
        confirmLabel: t(key),
        danger,
      },
      action,
    );
  const save = () =>
    draft &&
    void run(async () => {
      const { type, entry } = draft;
      const collection = type === "group" ? "groups" : "rules";
      await call(`mounts.${collection}.save`, {
        [type]: entry.value,
        expectedRevision: entry.revision || undefined,
      });
      setDraft(undefined);
    });
  const locked = busy || !!operationId;
  const phase = (value: string) => t(`mounts.shared.phase.${value}`, value);
  const icon = (
    key: `mounts.shared.${"reconnect" | "editGroup" | "removeGroup" | "start" | "stop" | "retry" | "open" | "editRule" | "removeRule"}`,
    glyph: React.ReactNode,
    onClick: () => void,
    disabled = locked,
  ) => (
    <Button
      variant="ghost"
      size="sm"
      title={t(key)}
      aria-label={t(key)}
      disabled={disabled}
      onClick={onClick}
    >
      {glyph}
    </Button>
  );
  return (
    <div className="shared-mounts" aria-busy={!snapshot && !error}>
      {!snapshot && !error && <p role="status">{t("common.loading")}</p>}
      {error && (
        <p role="alert" className="panel__error">
          {error}{" "}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setError("");
              requestRefresh();
            }}
          >
            {t("mounts.shared.refresh")}
          </Button>
        </p>
      )}
      {dependency === false && (
        <p role="status">
          {t("mounts.shared.dependencies")}{" "}
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => mutate("mounts.dependencies.documentation", {}, false)}
          >
            {t("mounts.shared.guide")}
          </Button>
        </p>
      )}
      {snapshot && (
        <>
          {write && (
            <div className="shared-mounts__actions">
              <Button
                size="sm"
                leading={<Plus size={14} />}
                disabled={locked}
                onClick={() =>
                  setDraft({
                    type: "group",
                    entry: {
                      revision: "",
                      value: { id: crypto.randomUUID(), hostId, name: "", autoReconnect: false },
                    },
                  })
                }
              >
                {t("mounts.shared.newGroup")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={locked || !snapshot.rules.length}
                onClick={() => mutate("mounts.runtime.startAll", { hostId })}
              >
                {t("mounts.shared.startAll")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={locked || !snapshot.rules.length}
                onClick={() => mutate("mounts.runtime.stopAll", { hostId })}
              >
                {t("mounts.shared.stopAll")}
              </Button>
            </div>
          )}
          {!snapshot.groups.length && <p>{t("mounts.shared.noGroups")}</p>}
          {snapshot.groups.map((entry) => {
            const group = entry.value;
            const params = { id: group.id, expectedRevision: entry.revision };
            const status = snapshot.connections.find((c) => c.groupId === group.id);
            const disconnected = !status || status.phase === "disconnected";
            const rules = snapshot.rules.filter((r) => r.value.groupId === group.id);
            return (
              <section className="shared-mounts__group" key={group.id} aria-label={group.name}>
                <div className="shared-mounts__row">
                  <div>
                    <strong>{group.name}</strong>{" "}
                    <span role="status">
                      {phase(status?.phase ?? "disconnected")}
                      {status?.phase === "retrying" && status.retryAt != null
                        ? ` (${Math.max(0, Math.ceil((status.retryAt - time) / 1000))}s)`
                        : ""}
                    </span>
                    {status?.error && (
                      <div className="panel__error">{presentError(status.error.message)}</div>
                    )}
                  </div>
                  {write && (
                    <div className="shared-mounts__actions">
                      {disconnected ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={locked}
                          onClick={() => mutate("mounts.groups.connect", params)}
                        >
                          {t("mounts.shared.connect")}
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={locked}
                          onClick={() => mutate("mounts.groups.disconnect", params)}
                        >
                          {t("mounts.shared.disconnect")}
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={locked || !rules.some((r) => r.value.autoMount)}
                        onClick={() =>
                          mutate("mounts.runtime.connectAndStartAuto", {
                            groupId: group.id,
                            expectedRevision: entry.revision,
                          })
                        }
                      >
                        {t("mounts.shared.startAuto")}
                      </Button>
                      {icon(
                        "mounts.shared.reconnect",
                        <RotateCw size={14} />,
                        () => mutate("mounts.groups.reconnect", params),
                        locked || disconnected,
                      )}
                      {icon(
                        "mounts.shared.editGroup",
                        <Pencil size={14} />,
                        () => setDraft({ type: "group", entry }),
                        locked || !disconnected,
                      )}
                      {icon("mounts.shared.removeGroup", <Trash2 size={14} />, () =>
                        confirmShared(
                          "mounts.shared.removeGroup",
                          () => mutate("mounts.groups.remove", { ...params, removeRules: true }),
                          true,
                        ),
                      )}
                    </div>
                  )}
                </div>
                {rules.map((rule) => {
                  const id = rule.value.id;
                  const state = snapshot.ruleStates.find((r) => r.ruleId === id);
                  const target = { id, expectedRevision: rule.revision };
                  return (
                    <div key={id} className="shared-mounts__row shared-mounts__rule">
                      <div>
                        <strong>{rule.value.name}</strong>{" "}
                        <span>{phase(state?.phase ?? "stopped")}</span>
                        <div className="shared-mounts__paths">
                          <code>{rule.value.remotePath}</code> →{" "}
                          <code>{rule.value.mountPoint}</code>
                        </div>
                        {state?.error && (
                          <div className="panel__error">{presentError(state.error.message)}</div>
                        )}
                      </div>
                      {write && (
                        <div className="shared-mounts__actions">
                          {state?.runtimeId || state?.desired
                            ? icon("mounts.shared.stop", <Square size={14} />, () =>
                                mutate("mounts.runtime.stop", {
                                  ...target,
                                  runtimeId: state.runtimeId ?? undefined,
                                }),
                              )
                            : icon(
                                "mounts.shared.start",
                                <Play size={14} />,
                                () => mutate("mounts.runtime.start", target),
                                locked || dependency === false,
                              )}
                          {state?.error &&
                            icon("mounts.shared.retry", <RotateCw size={14} />, () =>
                              mutate("mounts.runtime.retry", target),
                            )}
                          {state?.phase === "running" &&
                            icon("mounts.shared.open", <FolderOpen size={14} />, () =>
                              mutate(
                                "mounts.runtime.open",
                                { id, runtimeId: state.runtimeId },
                                false,
                              ),
                            )}
                          {icon(
                            "mounts.shared.editRule",
                            <Pencil size={14} />,
                            () => setDraft({ type: "rule", entry: rule }),
                            locked || !!state?.runtimeId || !!state?.desired,
                          )}
                          {icon("mounts.shared.removeRule", <Trash2 size={14} />, () =>
                            confirmShared(
                              "mounts.shared.removeRule",
                              () => mutate("mounts.rules.remove", target),
                              true,
                            ),
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {write && (
                  <Button
                    variant="ghost"
                    size="sm"
                    leading={<Plus size={14} />}
                    disabled={locked}
                    onClick={() =>
                      setDraft({
                        type: "rule",
                        entry: {
                          revision: "",
                          value: {
                            id: crypto.randomUUID(),
                            hostId,
                            groupId: group.id,
                            name: "",
                            remotePath: "/",
                            mountPoint: "",
                            readOnly: true,
                            autoMount: false,
                          },
                        },
                      })
                    }
                  >
                    {t("mounts.shared.newRule")}
                  </Button>
                )}
              </section>
            );
          })}
          {draft && write && (
            <SharedMountDraftForm draft={draft} locked={locked} setDraft={setDraft} save={save} />
          )}
          {legacy.length > 0 && (
            <section className="shared-mounts__group">
              <strong>{t("mounts.shared.legacy")}</strong>
              {legacy.map(({ mount }) => (
                <LegacyMountRow
                  key={mount.id}
                  mount={mount}
                  groups={snapshot.groups}
                  disabled={locked || !write}
                  convert={(group) =>
                    confirmShared("mounts.shared.migrate", () =>
                      mutate(
                        "mounts.legacy.convert",
                        {
                          id: mount.id,
                          ruleId: crypto.randomUUID(),
                          name: mount.remotePath.slice(0, 120),
                          groupId: group.value.id,
                          expectedGroupRevision: group.revision,
                        },
                        false,
                      ),
                    )
                  }
                />
              ))}
            </section>
          )}
        </>
      )}
      {operation && (
        <section className="shared-mounts__group" aria-label={t("mounts.shared.operation")}>
          <div role="status">
            {t("mounts.shared.operation")}: {phase(operation.phase)} (
            {operation.items.filter((item) => !["pending", "running"].includes(item.phase)).length}/
            {operation.items.length})
          </div>
          {operation.items
            .filter((item) => item.error)
            .map((item, index) => (
              <p className="panel__error" key={`${item.targetId}:${index}`}>
                {snapshot?.rules.find((r) => r.value.id === item.targetId)?.value.name ??
                  snapshot?.groups.find((g) => g.value.id === item.targetId)?.value.name ??
                  item.targetId}
                : {presentError(item.error?.message)}
              </p>
            ))}
          {write && operationId && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => mutate("mounts.operations.cancel", { id: operationId })}
            >
              {t("common.cancel")}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}
