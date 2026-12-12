import { reportError } from "@/lib/diagnostics";
import { useEffect, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { StatusDot } from "@/components/ui/display/Misc";
import { UpdatePill } from "@/components/layout/status/UpdatePill";
import { PluginSecurityBadge } from "@/features/plugins/components/PluginSecuritySection";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import { useWorkspace } from "@/store/workspace";
import { requestApplicationAction } from "@/lib/session/lifecycle/restart";
import { useStorage } from "@/store/storage";
import { PluginStatusItem } from "./PluginStatusItem";
import { useStatusBarContributions, wireStatusBarContributions } from "@/store/workspace/statusBar";
import { orderStatusItems } from "@/lib/plugins/workspace/statusBar";
import { isTauri } from "@/lib/api/ipc";
import { BackgroundTaskStatusButton } from "@/features/tasks/BackgroundTasks";
import { OutputStatusButton } from "@/features/output/OutputStatusButton";
import { ConnectionStatus } from "./ConnectionStatus";
import { useStatusActivity, type StatusActivityKind } from "@/store/workspace/statusActivity";

const ACTIVITY_PRIORITY: StatusActivityKind[] = [
  "connection",
  "marketplace",
  "plugins",
  "hosts",
  "startup",
];

export function StatusBar() {
  const { t } = useTranslation();
  const pendingRestart = useStorage((state) => state.restartPending);
  const info = useSettings((state) => state.info);
  const hostCount = useHosts((state) => state.hosts.length);
  const openPage = useWorkspace((state) => state.openPage);
  const activities = useStatusActivity((state) => state.activities);
  const ready = useStatusActivity((state) => state.ready);
  const activity = ACTIVITY_PRIORITY.find((kind) => Object.values(activities).includes(kind));

  const contributions = useStatusBarContributions((state) => state.items);
  useEffect(() => {
    if (!isTauri()) return;
    const controller = new AbortController();
    void wireStatusBarContributions(controller.signal).catch((error: unknown) =>
      reportError("plugins.statusBar", "subscribe", error),
    );
    return () => controller.abort();
  }, []);
  const pluginItems = (alignment: "left" | "right") =>
    contributions
      .filter((item) => item.alignment === alignment)
      .map((item) => ({
        id: `plugin:${item.pluginId}:${item.id}`,
        priority: item.priority,
        content: <PluginStatusItem item={item} />,
      }));
  const leftItems: StatusItem[] = [
    {
      id: "core.ready",
      priority: 10000,
      content: (
        <>
          <StatusDot tone={activity ? "accent" : ready ? "ok" : "idle"} />
          <span>
            {activity
              ? t(`status.activity.${activity}`)
              : ready
                ? t("status.ready")
                : t("status.activity.startup")}
          </span>
        </>
      ),
    },
    {
      id: "core.hosts",
      priority: 9000,
      content: (
        <>
          <span className="statusbar__sep" />
          <span className="statusbar__muted">{t("status.hosts", { count: hostCount })}</span>
        </>
      ),
    },
    { id: "core.connections", priority: 8999, content: <ConnectionStatus /> },
    ...pluginItems("left"),
  ];
  const rightItems: StatusItem[] = [
    ...pluginItems("right"),
    {
      id: "core.controls",
      priority: -10000,
      content: (
        <>
          {pendingRestart ? (
            <button
              type="button"
              className="statusbar__link restart-indicator"
              onClick={() => requestApplicationAction("restart")}
            >
              <RefreshCw size={13} /> {t("restart.now")}
            </button>
          ) : null}
          <BackgroundTaskStatusButton />
          <OutputStatusButton />
          <UpdatePill />
          <PluginSecurityBadge />
          <button
            type="button"
            className="statusbar__link"
            onClick={() => openPage("updates")}
            aria-label={t("settings.updatesSection")}
          >
            {t("status.version", { version: info?.version ?? "0.1.0" })}
          </button>
        </>
      ),
    },
  ];
  return (
    <footer className="statusbar">
      <StatusGroup items={leftItems} alignment="left" />
      <StatusGroup items={rightItems} alignment="right" />
    </footer>
  );
}

interface StatusItem {
  id: string;
  priority: number;
  content: ReactNode;
}
function StatusGroup({ items, alignment }: { items: StatusItem[]; alignment: "left" | "right" }) {
  return (
    <div className={`statusbar__group statusbar__group--${alignment}`}>
      {orderStatusItems(items).map((item) => (
        <div
          key={item.id}
          className={
            item.id.startsWith("plugin:")
              ? "statusbar__slot statusbar__slot--plugin"
              : "statusbar__slot"
          }
        >
          {item.content}
        </div>
      ))}
    </div>
  );
}
