import { CircleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useRemoteMonitor } from "@/features/monitor/runtime/sampling";
import { useMonitor } from "@/store/monitor/monitor";
import { formatPercent, formatBytes } from "@/lib/text/format";
import type { ServerRow } from "./serverBatch";

function Gauge({ label, value, detail }: { label: string; value: number | null; detail?: string }) {
  const percent = value === null ? null : Math.max(0, Math.min(100, value));
  return (
    <span className="server-load__gauge" title={detail}>
      <svg viewBox="0 0 54 54" aria-hidden="true">
        <circle cx="27" cy="27" r="24" />
        {percent !== null && (
          <circle
            className="server-load__fill"
            data-high={percent >= 90}
            cx="27"
            cy="27"
            r="24"
            pathLength="100"
            strokeDasharray={String(percent) + " 100"}
          />
        )}
      </svg>
      <strong>{percent == null ? "—" : formatPercent(percent)}</strong>
      <span>{label}</span>
    </span>
  );
}

function usage(used: number | null | undefined, total: number | null | undefined) {
  return used != null && total != null && total > 0
    ? { value: (100 * used) / total, detail: formatBytes(used) + " / " + formatBytes(total) }
    : { value: null };
}

export function ServerLoad({ row, active = true }: { row: ServerRow; active?: boolean }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(Boolean(entry?.isIntersecting)),
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  // SessionInfo uses the stored host verbatim. Only the display address adds IPv6 brackets.
  const { username, host, port } = row.host;
  const address = `${username}@${host}:${port}`;
  const session = row.busy ? undefined : row.sessions.find((s) => s.address === address);
  const id = session?.id ?? "";
  useRemoteMonitor(id, active && visible && !!id);
  const entry = useMonitor((s) => (id ? s.entries[id] : undefined));
  const stats = entry?.error ? null : entry?.stats;
  return (
    <span className="server-load" ref={ref}>
      <Gauge label={t("panel.cpu")} value={stats?.cpuPercent ?? null} />
      <Gauge label={t("panel.memory")} {...usage(stats?.memoryUsed, stats?.memoryTotal)} />
      <Gauge label={t("panel.disk")} {...usage(stats?.diskUsed, stats?.diskTotal)} />
      {entry?.error ? (
        <span className="server-overview__failure" role="status">
          <CircleAlert aria-hidden="true" size={14} />
          <span>{entry.error}</span>
        </span>
      ) : (
        <span className="server-load__average">
          {t("panel.load")}{" "}
          {entry?.loading && !stats
            ? t("common.loading")
            : (stats?.load?.map((v) => v.toFixed(2)).join(" / ") ?? "—")}
        </span>
      )}
    </span>
  );
}
