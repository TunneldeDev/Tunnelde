import type { Ref } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { useTaskPanelModel } from "@/lib/panels/models/taskModel";
import { usePanelViewState } from "@/lib/panels/state/viewState";
import type { BackgroundTaskEntry } from "@/lib/tasks/background";
import { taskPresentation } from "./presentation";
import { BackgroundTaskRow } from "./BackgroundTaskRow";

export function TaskGroup({
  name,
  stateKey,
  items,
  now,
  headingRef,
  defaultOpen = true,
  selectionMode = false,
  selected = [],
  onToggle,
}: {
  name: string;
  stateKey: string;
  items: BackgroundTaskEntry[];
  now: number;
  headingRef?: Ref<HTMLButtonElement>;
  defaultOpen?: boolean;
  selectionMode?: boolean;
  selected?: string[];
  onToggle?: (key: string) => void;
}) {
  const { t } = useTranslation();
  const model = useTaskPanelModel();
  const [expanded, setExpanded] = usePanelViewState(
    stateKey + ":expanded",
    defaultOpen,
    (v): v is boolean => typeof v === "boolean",
  );
  const [limit, setLimit] = usePanelViewState(
    stateKey + ":limit",
    20,
    (v): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 20 && v <= 100_000,
  );
  if (!items.length) return null;
  return (
    <section className="background-group">
      <button
        ref={headingRef}
        className="background-group__heading"
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <ChevronDown size={14} aria-hidden="true" />
        <span>{name}</span>
        <span className="background-group__count">{items.length}</span>
      </button>
      {expanded ? (
        <>
          {items.slice(0, limit).map((task) => {
            const View = taskPresentation(task.source) ?? BackgroundTaskRow;
            return (
              <div
                className={selectionMode ? "background-task-selection" : undefined}
                key={model.viewKey(task)}
              >
                {selectionMode ? (
                  <label className="background-task-selection__control">
                    <input
                      type="checkbox"
                      checked={selected.includes(task.key)}
                      aria-label={t("tasks.selectTask", { title: task.title })}
                      onChange={() => onToggle?.(task.key)}
                    />
                  </label>
                ) : null}
                <View task={task} now={now} />
              </div>
            );
          })}
          {items.length > limit ? (
            <Button
              size="sm"
              variant="ghost"
              className="background-group__more"
              onClick={() => setLimit(limit + 20)}
            >
              {t("tasks.more", { count: items.length - limit })}
            </Button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
