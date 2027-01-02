import { MONITOR_WINDOWS, monitorRangeKey } from "@/lib/monitor/ranges";
import type { SettingDefinition, SettingsGroup } from "../catalog";

export const MONITOR_GROUPS: SettingsGroup[] = [
  {
    id: "monitor-sampling",
    label: "settings.monitorSampling",
    keys: ["monitorIntervalMs", "monitorBackground", "monitorMode", "monitorBackgroundIntervalMs"],
  },
  {
    id: "monitor-charts",
    label: "settings.monitorCharts",
    keys: ["monitorWindowMinutes", "monitorHistoryMinutes"],
  },
];

const range = (value: number) => ({ value, label: monitorRangeKey(value) });

export const MONITOR_SETTINGS: SettingDefinition[] = [
  {
    key: "monitorIntervalMs",
    section: "monitor",
    kind: "number",
    label: "settings.monitorIntervalMs",
    hint: "settings.monitorIntervalMsHint",
    min: 1000,
    max: 30000,
    step: 1,
    numericUnits: [
      { label: "s", factor: 1000 },
      { label: "ms", factor: 1 },
    ],
  },
  {
    key: "monitorBackground",
    section: "monitor",
    kind: "toggle",
    label: "settings.monitorBackground",
    hint: "settings.monitorBackgroundHint",
  },
  {
    key: "monitorMode",
    section: "monitor",
    kind: "select",
    label: "settings.monitorMode",
    hint: "settings.monitorModeHint",
    dependsOn: "monitorBackground",
    options: [
      { value: "panel", label: "settings.monitorModePanel" },
      { value: "keep", label: "settings.monitorModeKeep" },
      { value: "connection", label: "settings.monitorModeConnection" },
    ],
  },
  {
    key: "monitorBackgroundIntervalMs",
    section: "monitor",
    kind: "select",
    label: "settings.monitorBackgroundIntervalMs",
    hint: "settings.monitorBackgroundIntervalMsHint",
    dependsOn: "monitorBackground",
    options: [
      { value: 0, label: "settings.monitorFollowForeground" },
      { value: 5000, label: "settings.seconds5" },
      { value: 10000, label: "settings.seconds10" },
      { value: 30000, label: "settings.seconds30" },
      { value: 60000, label: monitorRangeKey(1) },
    ],
  },
  {
    key: "monitorWindowMinutes",
    section: "monitor",
    kind: "select",
    label: "settings.monitorWindowMinutes",
    hint: "settings.monitorWindowMinutesHint",
    options: MONITOR_WINDOWS.map(range),
  },
  {
    key: "monitorHistoryMinutes",
    section: "monitor",
    kind: "select",
    label: "settings.monitorHistoryMinutes",
    hint: "settings.monitorHistoryMinutesHint",
    options: [60, 360, 1440].map(range),
  },
];
