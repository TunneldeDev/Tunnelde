import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Check, RotateCcw, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { habitStorage, subscribeHabits } from "@/lib/habits/storage";
import { DashboardWidget } from "@/features/monitor/components/MonitorDashboard";
import type { WidgetLayout } from "@/features/monitor/dashboardLayout";
import type { ServerRow } from "./serverBatch";

const key = "tunnelde.panels.server-overview.layout";
export function readServerLayout(raw: string | null, ids: string[]): WidgetLayout<string>[] {
  let stored: unknown;
  try {
    stored = JSON.parse(raw ?? "null");
  } catch {
    /* Restore defaults. */
  }
  const known = new Set(ids),
    seen = new Set<string>();
  const widgets: WidgetLayout<string>[] = [];
  if (
    stored &&
    typeof stored === "object" &&
    "version" in stored &&
    stored.version === 1 &&
    "widgets" in stored &&
    Array.isArray(stored.widgets)
  ) {
    for (const item of stored.widgets.slice(0, 1000)) {
      if (!item || !known.has(item.id) || seen.has(item.id)) continue;
      seen.add(item.id);
      widgets.push({
        id: item.id,
        columns: Number.isInteger(item.columns) ? Math.max(4, Math.min(12, item.columns)) : 6,
        height:
          typeof item.height === "number" && Number.isFinite(item.height)
            ? Math.max(280, Math.min(1200, item.height))
            : null,
      });
    }
  }
  return [
    ...widgets,
    ...ids.filter((id) => !seen.has(id)).map((id) => ({ id, columns: 6, height: null })),
  ];
}

export function ServerOverviewGrid({
  rows,
  visible,
  children,
}: {
  rows: ServerRow[];
  visible: Set<string>;
  children: (row: ServerRow) => ReactNode;
}) {
  const { t } = useTranslation();
  const raw = useSyncExternalStore(subscribeHabits, () => habitStorage.getItem(key));
  const ids = rows.map((row) => row.host.id);
  const widgets = readServerLayout(raw, ids);
  const byId = new Map(rows.map((row) => [row.host.id, row]));
  const [editing, setEditing] = useState(false),
    [saveError, setSaveError] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const source = useRef<string | null>(null),
    grid = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!grid.current) return;
    const measure = () => setWidth(grid.current?.getBoundingClientRect().width ?? 0);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(grid.current);
    return () => observer.disconnect();
  }, []);
  const save = (next: WidgetLayout<string>[]) => {
    try {
      habitStorage.setItem(key, JSON.stringify({ version: 1, widgets: next }));
      setSaveError(false);
      return true;
    } catch {
      setSaveError(true);
      return false;
    }
  };
  const move = (id: string, target: string) => {
    const from = widgets.findIndex((widget) => widget.id === id),
      to = widgets.findIndex((widget) => widget.id === target);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...widgets];
    next.splice(to, 0, ...next.splice(from, 1));
    save(next);
  };
  const shown = widgets.filter((widget) => visible.has(widget.id));
  const gridStyle = useMemo(
    () =>
      ({
        "--widget-min-columns":
          width >= 640 ? Math.min(12, Math.ceil(280 / ((width + 12) / 12))) : 12,
      }) as CSSProperties,
    [width],
  );
  return (
    <div
      className="monitor-dashboard server-overview__dashboard"
      data-editing={editing || undefined}
    >
      <div className="monitor-dashboard__toolbar">
        <span>{t(editing ? "monitorLayout.editHint" : "monitorLayout.autoHint")}</span>
        {editing && (
          <Button
            size="sm"
            variant="ghost"
            leading={<RotateCcw size={13} />}
            onClick={() => save(ids.map((id) => ({ id, columns: 6, height: null })))}
          >
            {t("monitorLayout.reset")}
          </Button>
        )}
        <Button
          size="sm"
          variant={editing ? "secondary" : "ghost"}
          leading={editing ? <Check size={13} /> : <SlidersHorizontal size={13} />}
          aria-pressed={editing}
          onClick={() => setEditing(!editing)}
        >
          {t(editing ? "monitorLayout.done" : "monitorLayout.edit")}
        </Button>
      </div>
      {saveError && (
        <p className="panel__error" role="alert">
          {t("monitorLayout.saveError")}
        </p>
      )}
      <div
        ref={grid}
        className="monitor-dashboard__grid"
        data-wide={width >= 640 || undefined}
        style={gridStyle}
      >
        {shown.map((widget, index) => (
          <DashboardWidget
            key={widget.id}
            widget={widget}
            title={byId.get(widget.id)!.host.name}
            width={width}
            editing={editing}
            dragging={dragging === widget.id}
            earlier={index ? () => move(widget.id, shown[index - 1]!.id) : undefined}
            later={
              index < shown.length - 1 ? () => move(widget.id, shown[index + 1]!.id) : undefined
            }
            update={(next) => save(widgets.map((item) => (item.id === next.id ? next : item)))}
            startOrder={() => {
              source.current = widget.id;
              setDragging(widget.id);
            }}
            endOrder={() => {
              source.current = null;
              setDragging(null);
            }}
            dropOrder={() => {
              if (source.current) move(source.current, widget.id);
              source.current = null;
              setDragging(null);
            }}
          >
            {children(byId.get(widget.id)!)}
          </DashboardWidget>
        ))}
      </div>
    </div>
  );
}
