export const MONITOR_WINDOWS = [1, 5, 15, 30, 60, 360, 720, 1440] as const;

type MonitorRangeKey = `settings.monitorRange${(typeof MONITOR_WINDOWS)[number]}`;

export function monitorRangeKey(minutes: number): MonitorRangeKey {
  const range = MONITOR_WINDOWS.find((value) => value === minutes) ?? 15;
  return `settings.monitorRange${range}`;
}
