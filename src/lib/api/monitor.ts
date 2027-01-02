import type { RemoteStats } from "./types";
import { diagnosticInvoke as invoke } from "./diagnosticInvoke";

export type ChartKind = "cpu" | "memory" | "network" | "disk";
export type ChartSeries = "cpu" | "memory" | "rx" | "tx" | "diskRead" | "diskWrite";

export interface MonitorSample {
  at: number;
  cpu: number | null;
  memory: number;
  disk: number | null;
  rx: number | null;
  tx: number | null;
  diskRead: number | null;
  diskWrite: number | null;
  breaks?: ChartSeries[];
}

export type ChartSummaries = Record<ChartKind, { count: number; average: number; max: number }>;

export interface MonitorFrame {
  stats: RemoteStats | null;
  error: unknown;
  loading: boolean;
  paused: boolean;
  minutes: number;
  followDefault: boolean;
  window: {
    count: number;
    samples: MonitorSample[];
    summaries: ChartSummaries;
    recent?: MonitorSample[];
  } | null;
}

export interface MonitorView {
  open: boolean;
  visible: boolean;
  overview: boolean;
}

export type MonitorAction =
  | { action: "pause"; paused: boolean }
  | { action: "range"; minutes: number | null }
  | { action: "refresh" };

type MonitorCommand = { action: "view"; view: MonitorView } | MonitorAction;

export function createMonitorClient(document: string) {
  return {
    control: (sessionId: string, request: MonitorCommand) =>
      invoke<void>("monitor_control", { document, sessionId, request }),
    frame: (sessionId: string) =>
      invoke<MonitorFrame | null>("monitor_frame", { document, sessionId }),
  };
}

export type MonitorClient = ReturnType<typeof createMonitorClient>;
