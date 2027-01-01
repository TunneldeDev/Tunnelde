import type { Settings, SettingsPatch } from "@/lib/api/types";
import { parseSettingsJson as parse, settingsJsonSnapshot } from "@/lib/prefs/jsonDocument";
import { sameSettings } from "@/lib/prefs/profiles";
import { useSettings } from "@/store/preferences/settings";
import type { EditorEntry } from ".";

export { settingsJsonSnapshot } from "@/lib/prefs/jsonDocument";

export const SETTINGS_EDITOR_ID = "editor:settings-json";
export const SETTINGS_EDITOR_PATH = "tunnelde://settings/settings.json";

export function settingsJsonText() {
  return JSON.stringify(settingsJsonSnapshot(useSettings.getState().settings), null, 2);
}

export function createSettingsEditorEntry(): EditorEntry {
  const content = settingsJsonText();
  return {
    tabId: SETTINGS_EDITOR_ID,
    origin: { kind: "settings" },
    sessionId: null,
    path: SETTINGS_EDITOR_PATH,
    name: "settings.json",
    content,
    baseline: content,
    baselineLoaded: true,
    encoding: "utf-8",
    bom: false,
    loading: false,
    saving: false,
    error: null,
    documentId: crypto.randomUUID(),
    version: 0,
  };
}

/** Capture only the user's changed keys. The ordered native writer checks the
 * original values under its lock before running the existing settings validation. */
export async function saveSettingsDocument(entry: EditorEntry): Promise<string> {
  const submitted = parse(entry.content);
  const baseline = parse(entry.baseline);
  const patch = Object.fromEntries(
    Object.entries(submitted).filter(([key, value]) => !sameSettings(value, baseline[key])),
  ) as SettingsPatch;
  const current = parse(settingsJsonText());
  const expected = Object.fromEntries(
    Object.keys(patch).map((key) => [
      key,
      Object.hasOwn(baseline, key) ? baseline[key] : current[key],
    ]),
  );
  if (Object.keys(patch).length) {
    let saved: Settings | undefined;
    if (
      !(await useSettings.getState().updateJson(patch, expected, (settings) => {
        saved = settings;
      }))
    )
      throw new Error(useSettings.getState().error ?? "settings.jsonSaveFailed");
    // Sanitization may normalize a submitted value. Keep untouched baseline keys
    // so unrelated owner changes are never mistaken for edits in this buffer.
    if (!saved) throw new Error("settings.jsonSaveFailed");
    for (const key of Object.keys(patch)) submitted[key] = saved[key as keyof Settings];
    // Reducing retention can also shorten the window without a separate edit.
    if (
      patch.monitorHistoryMinutes !== undefined &&
      typeof submitted.monitorWindowMinutes === "number" &&
      submitted.monitorWindowMinutes > saved.monitorHistoryMinutes
    ) {
      submitted.monitorWindowMinutes = saved.monitorWindowMinutes;
    }
  }
  const document = settingsJsonSnapshot(submitted);
  return sameSettings(document, JSON.parse(entry.content))
    ? entry.content
    : JSON.stringify(document, null, 2);
}

/** Explicit conflict replacement carries only the original user diff forward. */
export function rebaseSettingsDraft(entry: EditorEntry, current: string): string {
  const draft = parse(entry.content);
  const baseline = parse(entry.baseline);
  const merged = parse(current);
  for (const [key, value] of Object.entries(draft)) {
    if (!sameSettings(value, baseline[key])) merged[key] = value;
  }
  return JSON.stringify(settingsJsonSnapshot(merged), null, 2);
}
