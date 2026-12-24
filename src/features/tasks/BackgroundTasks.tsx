import { useTaskPanelModel } from "@/lib/panels/models/taskModel";
import { PanelViewStateGroup, usePanelViewState } from "@/lib/panels/state/viewState";
import { ListTodo, CheckCheck, ListChecks, ShieldAlert, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { PanelHeader, useWorkbenchPanel } from "@/components/layout/panels/WorkbenchPanel";
import { togglePanelAt } from "@/lib/panels/presentation/controller";
import { cn } from "@/lib/text/format";
import {
  useBackgroundTasks,
  isFinishedTask,
  isListedTask,
  canClearBackgroundTask,
} from "@/lib/tasks/background";
import { useBackgroundTaskPanel } from "@/store/backgroundTaskPanel";
import { TaskGroup } from "./TaskGroup";
import type { BackgroundTaskEntry } from "@/lib/tasks/background";
import { toast } from "@/store/ui/toasts";
import { presentError } from "@/lib/api/errors";
import { Menu, type MenuAction } from "@/components/ui/overlay/Menu";
import { ConfirmDialog } from "@/components/ui/overlay/ConfirmDialog";
import { usePanelInteraction, type PanelInteractionRelease } from "@/lib/panels/state/interaction";
import { BackgroundTasksSurface } from "./components/BackgroundTasksSurface";
import "./backgroundTasks.css";

export function BackgroundTaskStatusButton({ floating = false }: { floating?: boolean }) {
  const { t } = useTranslation();
  const open = useBackgroundTaskPanel((s) => s.open);
  const items = useBackgroundTasks((s) => s.items);
  const visible = items.filter(isListedTask);
  const running = visible.filter((item) => item.status === "running");
  const paused = visible.filter((item) => item.status === "paused");
  const attention = visible.filter((item) => item.status === "attention").length;
  const fractions = running.map((item) => {
    const progress = item.progress;
    const total = progress?.unit === "percent" ? 100 : progress?.total;
    return progress &&
      Number.isFinite(progress.completed) &&
      total &&
      Number.isFinite(total) &&
      total > 0
      ? Math.max(0, Math.min(1, progress.completed / total))
      : null;
  });
  const percent =
    running.length && fractions.every((value) => value !== null)
      ? Math.floor(
          (fractions.reduce<number>((sum, value) => sum + (value ?? 0), 0) / running.length) * 100,
        )
      : null;
  const label = running.length
    ? t("tasks.active", { count: running.length })
    : paused.length
      ? t("tasks.pausedCount", { count: paused.length })
      : t("tasks.title");
  const progressLabel =
    percent !== null ? t("tasks.aggregateProgress", { percent }) : t("tasks.progressUnknown");
  const hint = [
    label,
    ...(running.length ? [progressLabel] : []),
    ...[...running, ...paused].slice(0, 3).map((item) => item.title),
    ...(attention ? [t("tasks.attentionCount", { count: attention })] : []),
  ].join("\n");
  return (
    <button
      type="button"
      className={cn(
        "statusbar__link statusbar__panel-button background-status",
        floating && "is-floating",
        running.length > 0 && "is-running",
        paused.length > 0 && !running.length && "is-paused",
        attention > 0 && "needs-attention",
      )}
      aria-label={t("tasks.title")}
      aria-description={hint}
      title={hint}
      aria-expanded={open}
      aria-controls="sidebar-tasks"
      data-panel-trigger="tasks"
      data-task-trigger
      onClick={() => togglePanelAt("tasks", "floating")}
    >
      <ListTodo size={13} />
      <span aria-live="polite" aria-atomic="true">
        {label}
      </span>
      {percent !== null ? <span className="background-status__percent">{percent}%</span> : null}
      {running.length ? (
        <>
          <span
            key={running.map((item) => item.key).join("|")}
            className="background-status__pulse"
            aria-hidden="true"
          />
          <span
            className={cn("background-status__progress", percent === null && "is-indeterminate")}
            role="progressbar"
            aria-label={t("tasks.aggregateProgressLabel")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            aria-valuetext={progressLabel}
          >
            <span style={{ width: percent === null ? undefined : `${percent}%` }} />
          </span>
        </>
      ) : null}
      {attention > 0 ? <span className="background-status__badge">{attention}</span> : null}
    </button>
  );
}

/** Compatibility export; presentation is now the shared floating layer. */
export { FloatingPanelLayer as BackgroundTasks } from "@/components/layout/sidebar/SidebarDock";

export function DockedBackgroundTasks() {
  const { t } = useTranslation();
  const model = useTaskPanelModel();
  const allItems = model.items;
  const items = allItems.filter(isListedTask);
  const dismissed = allItems.filter((item) => item.visible !== false && item.dismissed);
  const scope = useWorkbenchPanel();
  const visible = scope?.visible ?? true;
  const embedded = scope?.location !== "floating";
  const [now, setNow] = useState(Date.now);
  const [clearing, setClearing] = useState(false);
  const [selectionMode, setSelectionMode] = usePanelViewState(
    "tasks:selectionMode",
    false,
    (v): v is boolean => typeof v === "boolean",
  );
  const [selected, setSelected] = usePanelViewState(
    "tasks:selected",
    [] as string[],
    (v): v is string[] => Array.isArray(v) && v.every((key) => typeof key === "string"),
  );
  const [request, setRequest] = useState<{
    kind: "all" | "unfinished" | "removed";
    tasks: BackgroundTaskEntry[];
    run: typeof model.run;
  } | null>(null);
  const confirm = request?.kind;
  const requesting = useRef(false);
  const [managing, setManaging] = useState(false);
  const acquireInteraction = usePanelInteraction();
  const interaction = useRef<PanelInteractionRelease | null>(null);
  const clearingRef = useRef(false);
  const attentionHeading = useRef<HTMLButtonElement>(null);
  const dismissedHeading = useRef<HTMLButtonElement>(null);
  const focused = useRef<HTMLElement | null>(null);
  const previousCount = useRef(dismissed.length);
  useLayoutEffect(() => {
    const before = previousCount.current;
    previousCount.current = dismissed.length;
    // Moving a row unmounts both its controls and its confirmation dialog.
    // Follow it only when the user lost focus as a result.
    if (!focused.current || focused.current.isConnected) return;
    focused.current = null;
    if (before === dismissed.length || !visible || document.activeElement !== document.body) return;
    const destination = dismissed.length > before ? dismissedHeading : attentionHeading;
    destination.current?.focus();
  }, [allItems, dismissed.length, visible]);
  const running = items.some((item) => item.status === "running");
  useEffect(() => {
    if (!running || !visible) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, visible]);
  const active = items.filter((item) => ["running", "paused"].includes(item.status));
  const attention = items.filter((item) => item.status === "attention");
  const finished = items.filter(isFinishedTask);
  const clearable = items.filter(canClearBackgroundTask).length;
  const clearFinished = async () => {
    if (clearingRef.current) return;
    clearingRef.current = true;
    setClearing(true);
    try {
      const errors = await model.clear();
      if (errors.count)
        toast(t("tasks.clearFailed", { count: errors.count, error: errors.first ?? "" }), "error");
    } catch (error) {
      toast(presentError(error), "error");
    } finally {
      clearingRef.current = false;
      setClearing(false);
    }
  };
  const selectable = allItems.filter((item) => item.visible !== false);
  const selectedTasks = selectable.filter((item) => selected.includes(item.key));
  const selectedActive = selectedTasks.filter((task) => !task.dismissed);
  const selectedRemoved = selectedTasks.filter((task) => task.dismissed);
  const requestManagement = async (
    kind: "all" | "unfinished" | "removed",
    tasks: BackgroundTaskEntry[],
  ) => {
    if (requesting.current || managing || !tasks.length) return;
    requesting.current = true;
    try {
      interaction.current = await acquireInteraction();
      setRequest({ kind, tasks, run: model.run });
    } catch (error) {
      toast(presentError(error), "error");
    } finally {
      requesting.current = false;
    }
  };
  const releaseInteraction = async () => {
    const release = interaction.current;
    interaction.current = null;
    if (release) await release().catch((error) => toast(presentError(error), "error"));
  };
  const manageSelection = async () => {
    if (managing || !request) return;
    setManaging(true);
    try {
      const operation = request.kind === "removed" ? "delete" : "forceRemove";
      for (const task of request.tasks) {
        try {
          await request.run(task, operation, interaction.current?.id);
        } catch (error) {
          toast(presentError(error), "error");
        }
      }
      setSelected([]);
      setSelectionMode(false);
      setRequest(null);
    } finally {
      await releaseInteraction();
      setManaging(false);
    }
  };
  const menu: MenuAction[] = [
    {
      label: t(selectionMode ? "tasks.selectionDone" : "tasks.selectTasks"),
      icon: <ListChecks size={14} />,
      checked: selectionMode,
      checkable: "checkbox",
      onSelect: () => {
        setSelectionMode(!selectionMode);
        setSelected([]);
      },
    },
    {
      label: t("tasks.forceRemoveAll"),
      icon: <ShieldAlert size={14} />,
      danger: true,
      disabled: !items.length,
      separatorBefore: true,
      onSelect: () => void requestManagement("all", items),
    },
    {
      label: t("tasks.forceRemoveUnfinished"),
      icon: <ShieldAlert size={14} />,
      danger: true,
      disabled: !items.some((task) => !isFinishedTask(task)),
      onSelect: () =>
        void requestManagement(
          "unfinished",
          items.filter((task) => !isFinishedTask(task)),
        ),
    },
    {
      label: t("tasks.permanentlyDeleteRemoved"),
      icon: <Trash2 size={14} />,
      danger: true,
      disabled: !dismissed.length,
      separatorBefore: true,
      onSelect: () => void requestManagement("removed", dismissed),
    },
  ];
  return (
    <PanelViewStateGroup name="tasks.rows">
      <div className="background-panel is-embedded">
        <PanelHeader view="tasks" />
        <div className="background-panel__toolbar">
          <Button
            size="sm"
            variant="ghost"
            leading={<CheckCheck size={13} />}
            disabled={clearing || !clearable}
            aria-label={t("tasks.clearFinished")}
            aria-busy={clearing}
            title={t("tasks.clearHint")}
            onClick={() => void clearFinished()}
          >
            {t(clearing ? "tasks.clearing" : "tasks.clearFinished")}
            {clearable > 0 ? (
              <span className="background-panel__clear-count" aria-hidden="true">
                {clearable}
              </span>
            ) : null}
          </Button>
          <Menu
            label={t("tasks.manage")}
            items={menu}
            menuClassName="background-panel__manage-menu"
          />
          {selectionMode ? (
            <span className="background-panel__selection">
              {t("tasks.selectedCount", { count: selectedTasks.length })}
            </span>
          ) : null}
          {selectionMode && selectedActive.length > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void requestManagement("all", selectedActive)}
            >
              {t("tasks.forceRemoveSelected")}
            </Button>
          ) : null}
          {selectionMode && selectedRemoved.length > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void requestManagement("removed", selectedRemoved)}
            >
              {t("tasks.permanentlyDeleteSelected")}
            </Button>
          ) : null}
        </div>
        {selectionMode ? (
          <div className="background-panel__selection-actions">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelected(selectable.map((task) => task.key))}
            >
              {t("tasks.selectAll")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelected([])}
              disabled={!selected.length}
            >
              {t("tasks.clearSelection")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelectionMode(false);
                setSelected([]);
              }}
            >
              {t("tasks.cancelSelection")}
            </Button>
          </div>
        ) : null}
        <BackgroundTasksSurface entries={allItems} embedded={embedded} visible={visible}>
          <div
            className="background-panel__body"
            data-panel-scroll="tasks.body"
            onFocusCapture={(event) => {
              focused.current = event.target;
            }}
          >
            {!items.length && !dismissed.length ? (
              <p className="background-panel__empty">{t("tasks.empty")}</p>
            ) : (
              <>
                <TaskGroup
                  stateKey="tasks.active"
                  name={t("tasks.inProgress")}
                  items={active}
                  now={now}
                  selectionMode={selectionMode}
                  selected={selected}
                  onToggle={(key) =>
                    setSelected(
                      selected.includes(key)
                        ? selected.filter((value) => value !== key)
                        : [...selected, key],
                    )
                  }
                />
                <TaskGroup
                  stateKey="tasks.attention"
                  headingRef={attentionHeading}
                  name={t("tasks.attention")}
                  items={attention}
                  now={now}
                  selectionMode={selectionMode}
                  selected={selected}
                  onToggle={(key) =>
                    setSelected(
                      selected.includes(key)
                        ? selected.filter((value) => value !== key)
                        : [...selected, key],
                    )
                  }
                />
                <TaskGroup
                  stateKey="tasks.finished"
                  name={t("tasks.finished")}
                  items={finished}
                  now={now}
                  defaultOpen={false}
                  selectionMode={selectionMode}
                  selected={selected}
                  onToggle={(key) =>
                    setSelected(
                      selected.includes(key)
                        ? selected.filter((value) => value !== key)
                        : [...selected, key],
                    )
                  }
                />
                {dismissed.length > 0 && (
                  <TaskGroup
                    stateKey="tasks.dismissed"
                    headingRef={dismissedHeading}
                    name={t("tasks.dismissed")}
                    items={dismissed}
                    now={now}
                    defaultOpen={false}
                    selectionMode={selectionMode}
                    selected={selected}
                    onToggle={(key) =>
                      setSelected(
                        selected.includes(key)
                          ? selected.filter((value) => value !== key)
                          : [...selected, key],
                      )
                    }
                  />
                )}
              </>
            )}
          </div>
        </BackgroundTasksSurface>
        {confirm ? (
          <ConfirmDialog
            title={t(
              confirm === "removed"
                ? "tasks.permanentlyDeleteRemoved"
                : confirm === "unfinished"
                  ? "tasks.forceRemoveUnfinished"
                  : "tasks.forceRemoveAll",
            )}
            body={t(
              confirm === "removed" ? "tasks.permanentlyDeleteConfirm" : "tasks.forceRemoveConfirm",
              { count: request?.tasks.length ?? 0 },
            )}
            confirmLabel={t(
              confirm === "removed" ? "tasks.permanentlyDelete" : "tasks.forceRemove",
            )}
            danger
            focusCancel
            onConfirm={manageSelection}
            onClose={() => {
              if (!managing) {
                setRequest(null);
                void releaseInteraction();
                setSelected([]);
              }
            }}
          />
        ) : null}
      </div>
    </PanelViewStateGroup>
  );
}
