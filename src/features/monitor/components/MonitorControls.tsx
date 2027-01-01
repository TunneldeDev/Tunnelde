import { CircleAlert, Pause, Play, RefreshCw, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/form/Button";
import { Select } from "@/components/ui/form/Select";
import { MONITOR_WINDOWS, monitorRangeKey } from "@/lib/monitor/ranges";
import type { MonitorEntry } from "@/store/monitor/monitor";
import { useSettings } from "@/store/preferences/settings";
import { useWorkspace } from "@/store/workspace";
import { useNavigation } from "@/store/workspace/navigation";
import { nativeMonitor } from "../runtime/native";
import { refreshRemoteMonitor } from "../runtime/sampling";

export function MonitorControls({
  sessionId,
  entry,
  count,
}: {
  sessionId: string;
  entry?: MonitorEntry;
  count: number;
}) {
  const { t, i18n } = useTranslation();
  const retention = useSettings((state) => state.settings.monitorHistoryMinutes);
  const initial = useSettings((state) => state.settings.monitorWindowMinutes);
  const recording = entry?.recording;
  const paused = recording?.paused ?? false;
  const native = nativeMonitor();
  const waiting = !entry?.stats && !entry?.error && !paused;
  const timestamp = entry?.stats?.sampledAt;
  const status = paused ? "paused" : entry?.error ? "error" : waiting ? "waiting" : "live";
  return (
    <div className="monitor-controls">
      <div className="monitor-controls__status" data-status={status}>
        {entry?.error ? (
          <CircleAlert aria-hidden size={13} />
        ) : (
          <span className="monitor-dot" aria-hidden />
        )}
        <span>
          {paused
            ? t("monitor.paused")
            : waiting
              ? t("panel.waiting")
              : t("monitor.live", { count })}
        </span>
        {timestamp != null && (
          <time dateTime={new Date(timestamp).toISOString()} title={t("monitor.lastSample")}>
            {new Date(timestamp).toLocaleTimeString(i18n.resolvedLanguage, { hour12: false })}
          </time>
        )}
      </div>
      {native && (
        <Select
          className="monitor-controls__range"
          label={t("monitor.range")}
          value={recording?.followDefault === false ? String(recording.minutes) : "default"}
          options={[
            {
              value: "default",
              label: t("monitor.defaultRange", { range: t(monitorRangeKey(initial)) }),
            },
            ...MONITOR_WINDOWS.filter((minutes) => minutes <= retention).map((minutes) => ({
              value: String(minutes),
              label: t(monitorRangeKey(minutes)),
            })),
          ]}
          onChange={(value) =>
            native.control(sessionId, {
              action: "range",
              minutes: value === "default" ? null : Number(value),
            })
          }
        />
      )}
      <div className="monitor-controls__actions">
        {native && (
          <IconButton
            label={t(paused ? "monitor.resume" : "monitor.pause")}
            active={paused}
            onClick={() => native.control(sessionId, { action: "pause", paused: !paused })}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
          </IconButton>
        )}
        <IconButton
          label={t("common.refresh")}
          disabled={paused || !!entry?.loading}
          onClick={() => refreshRemoteMonitor(sessionId)}
        >
          <RefreshCw size={14} />
        </IconButton>
        <IconButton
          label={t("monitor.preferences")}
          onClick={() => {
            useNavigation.getState().selectSettings("monitor");
            useWorkspace.getState().openPage("settings");
          }}
        >
          <Settings2 size={15} />
        </IconButton>
      </div>
    </div>
  );
}
