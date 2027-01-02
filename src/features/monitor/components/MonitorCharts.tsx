import { memo } from "react";
import { useTranslation } from "react-i18next";
import type { ChartKind, ChartSummaries } from "@/lib/api/monitor";
import { formatBytes, formatPercent } from "@/lib/text/format";
import { summarize, type MonitorSample } from "@/store/monitor/monitorHistory";
import { MonitorChart } from "../MonitorChart";

const labels = {
  cpu: "panel.cpu",
  memory: "panel.memory",
  network: "panel.network",
  disk: "monitor.diskIo",
} as const;

function reading(sample: MonitorSample, kind: ChartKind) {
  if (kind === "cpu" || kind === "memory") return sample[kind];
  const first = kind === "network" ? sample.rx : sample.diskRead;
  const second = kind === "network" ? sample.tx : sample.diskWrite;
  return first != null && second != null ? first + second : null;
}

function fallbackSummary(samples: MonitorSample[], kind: ChartKind) {
  const values = samples.map((sample) => reading(sample, kind));
  return { ...summarize(values), count: values.filter((value) => value != null).length };
}

export const MonitorMetric = memo(function MonitorMetric({
  samples,
  kind,
  summary,
}: {
  samples: MonitorSample[];
  kind: ChartKind;
  summary?: ChartSummaries[ChartKind];
}) {
  const { t } = useTranslation();
  const latest = samples.at(-1);
  const current = latest ? reading(latest, kind) : null;
  const label = t(labels[kind]);
  const format = (v: number) =>
    kind === "cpu" || kind === "memory" ? formatPercent(v) : `${formatBytes(v)}/s`;
  const { count, average, max } = summary ?? fallbackSummary(samples, kind);
  return (
    <article className="monitor-card">
      <header className="monitor-card__head">
        <span className="monitor-card__label">{label}</span>
        <span className="monitor-card__value">{current == null ? "—" : format(current)}</span>
      </header>
      <MonitorChart samples={samples} kind={kind} label={label} />
      <p className="monitor-card__caption">
        {count
          ? `${t("monitor.average")} ${format(average)} · ${t("monitor.peak")} ${format(max)}`
          : t("monitor.unavailable")}
      </p>
    </article>
  );
});

export function MonitorCharts({ samples }: { samples: MonitorSample[] }) {
  return (
    <div className="monitor-grid">
      {(["cpu", "memory", "network", "disk"] as const).map((kind) => (
        <MonitorMetric key={kind} samples={samples} kind={kind} />
      ))}
    </div>
  );
}
