import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/ui/display/Misc";
import { useMonitorEntry, useRemoteMonitor } from "./runtime/sampling";
import { useMonitorHistory, type MonitorSample } from "@/store/monitor/monitorHistory";
import { useSsh } from "@/store/session/ssh";
import { MonitorDashboard } from "./components/MonitorDashboard";
import { MonitorSurface } from "./components/MonitorSurface";
import { MonitorControls } from "./components/MonitorControls";

const EMPTY: MonitorSample[] = [];

export function MonitorPage({ sessionId, active = true }: { sessionId: string; active?: boolean }) {
  const { t } = useTranslation();
  const session = useSsh((state) => state.sessions.find((item) => item.id === sessionId) ?? null);
  const fixtureSamples = useMonitorHistory((state) => state.samples[sessionId] ?? EMPTY);
  const visible = useRemoteMonitor(sessionId, active && session !== null, "page");
  const entry = useMonitorEntry(sessionId, visible);
  const window = entry?.recording?.window;
  const samples = window?.samples ?? fixtureSamples;
  if (!session)
    return (
      <div className="page">
        <EmptyState title={t("ssh.sessionEnded")} />
      </div>
    );
  return (
    <div className="monitor-page">
      <header className="monitor-head">
        <div className="monitor-head__identity">
          <span className="monitor-head__title" title={session.title}>
            {session.title}
          </span>
          <span className="monitor-head__meta" title={session.address}>
            {session.address}
          </span>
        </div>
        <MonitorControls
          sessionId={sessionId}
          entry={entry}
          count={window?.count ?? samples.length}
        />
      </header>
      {entry?.error ? (
        <p className="panel__error" role="alert">
          {entry.error}
        </p>
      ) : null}
      <MonitorSurface session={session} samples={samples} entry={entry} visible={visible}>
        <MonitorDashboard
          key={session.hostId}
          hostId={session.hostId}
          stats={entry?.stats ?? null}
          samples={samples}
          summaries={window?.summaries}
        />
      </MonitorSurface>
    </div>
  );
}
