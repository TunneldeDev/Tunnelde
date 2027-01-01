import { create } from "zustand";

import { applyAppearance, resolveLanguage } from "@/lib/prefs/appearance";
import { createDefaultSettings, DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { api, isTauri } from "@/lib/api/ipc";
import type { AppInfo, Settings, SettingsPatch } from "@/lib/api/types";
import { setLanguage } from "@/i18n/i18n";
import i18n from "@/i18n/i18n";
import { toast } from "@/store/ui/toasts";
import { presentError } from "@/lib/api/errors";
import type { ApplySettingsProfile } from "@/lib/prefs/profiles";
import type { ProxyEdit, ProxySaved } from "@/lib/api/credentials";

let requestedLocale: string | undefined;
let appliedLocale: string | undefined;
let changingLocale = false;

function applyNativeLocale(language: string): void {
  requestedLocale = language;
  if (changingLocale || appliedLocale === language) return;
  changingLocale = true;
  void (async () => {
    try {
      while (requestedLocale !== appliedLocale) {
        const next: string = requestedLocale!;
        try {
          await api.setLocale(next);
          appliedLocale = next;
        } catch {
          // Retry on the next settings application; never leave a rejected queue.
          if (requestedLocale === next) break;
        }
      }
    } finally {
      changingLocale = false;
    }
  })();
}

interface SettingsStore {
  settings: Settings;
  info: AppInfo | null;
  ready: boolean;
  saving: boolean;
  error: string | null;
  load: () => Promise<void>;
  update: (patch: SettingsPatch) => Promise<boolean>;
  updateJson: (
    patch: SettingsPatch,
    expected?: Record<string, unknown>,
    committed?: (settings: Settings) => void,
  ) => Promise<boolean>;
  applyProfile: (request: ApplySettingsProfile) => Promise<boolean>;
  reset: () => Promise<void>;
  applyRemote: (settings: Settings) => void;
  saveProxyProfile: (edit: ProxyEdit) => Promise<ProxySaved>;
}

export function applySettings(settings: Settings): void {
  applyAppearance(settings);
  const language = resolveLanguage(settings.language, [
    ...(useSettings.getState().info?.systemLanguages ?? []),
    ...navigatorLanguages(),
  ]);
  setLanguage(language);
  if (isTauri()) {
    applyNativeLocale(language);
  }
}

/** The OS UI language reported by the webview, best match first. */
function navigatorLanguages(): readonly string[] {
  if (typeof navigator === "undefined") {
    return [];
  }
  const list = navigator.languages?.length ? navigator.languages : [navigator.language];
  return list.filter((value): value is string => typeof value === "string" && value.length > 0);
}

export const useSettings = create<SettingsStore>((set, get) => {
  let queue: Promise<unknown> = Promise.resolve();
  let loading: Promise<void> | null = null;
  let confirmed = DEFAULT_SETTINGS;
  let remoteRevision = 0;
  let requestOrder = 0;
  let appliedOrder = 0;
  let proxySaving = 0;
  const pending: SettingsPatch[] = [];
  const applyPatch = (value: Settings, patch: SettingsPatch): Settings => ({
    ...value,
    ...patch,
    monitorWindowMinutes: Math.min(
      patch.monitorWindowMinutes ?? value.monitorWindowMinutes,
      patch.monitorHistoryMinutes ?? value.monitorHistoryMinutes,
    ),
    ...(patch.monoFont !== undefined && patch.fontSelections === undefined
      ? { fontSelections: { ...value.fontSelections, mono: null } }
      : {}),
  });
  const display = () => {
    const settings = pending.reduce<Settings>(applyPatch, confirmed);
    applySettings(settings);
    set({ settings, saving: pending.length > 0 || proxySaving > 0 });
  };
  const commit = (
    patch: SettingsPatch,
    reset = false,
    profile?: ApplySettingsProfile,
    optimistic = true,
    expected?: Record<string, unknown>,
    committed?: (settings: Settings) => void,
  ): Promise<boolean> => {
    if (pending.length === 0) confirmed = get().settings;
    pending.push(optimistic ? patch : {});
    display();
    const task = queue.then(async () => {
      let ok = true;
      try {
        const revision = remoteRevision;
        const order = ++requestOrder;
        const saved = isTauri()
          ? await (profile
              ? api.applySettingsProfile(profile)
              : reset
                ? api.resetSettings()
                : expected === undefined
                  ? api.updateSettings(patch)
                  : api.updateSettings(patch, expected))
          : applyPatch(confirmed, patch);
        // Native events can overtake their invocation response. A confirmed
        // later event must not be replaced by an older write's return value.
        if (revision === remoteRevision && order >= appliedOrder) {
          confirmed = saved;
          appliedOrder = order;
        }
        committed?.(saved);
        set({ error: null });
      } catch (error) {
        ok = false;
        set({ error: presentError(error) });
        if (expected !== undefined) throw error;
        toast(presentError(error), "error");
      } finally {
        pending.shift();
        display();
      }
      return ok;
    });
    queue = task.catch(() => undefined);
    return task;
  };
  return {
    settings: DEFAULT_SETTINGS,
    info: null,
    ready: false,
    saving: false,
    error: null,

    load: () => {
      if (loading) return loading;
      const task = queue.then(async () => {
        if (!isTauri()) {
          display();
          set({ ready: true });
          return;
        }
        const revision = remoteRevision;
        const order = ++requestOrder;
        const [settings, info] = await Promise.allSettled([api.settings(), api.appInfo()]);
        if (
          settings.status === "fulfilled" &&
          revision === remoteRevision &&
          order >= appliedOrder
        ) {
          confirmed = settings.value;
          appliedOrder = order;
        }
        if (info.status === "fulfilled") set({ info: info.value });
        const failed =
          settings.status === "rejected" ? settings : info.status === "rejected" ? info : null;
        display();
        set({ ready: true, error: failed ? presentError(failed.reason) : null });
      });
      queue = task.catch(() => undefined);
      loading = task.finally(() => {
        loading = null;
      });
      return loading;
    },

    update: (patch) => commit(patch),
    // Raw JSON must pass native deserialization before reaching appearance or views.
    updateJson: (patch, expected, committed) =>
      isTauri()
        ? commit(
            structuredClone(patch),
            false,
            undefined,
            false,
            structuredClone(expected),
            committed,
          )
        : Promise.resolve(false),
    saveProxyProfile: (edit) => {
      const captured = structuredClone(edit);
      if (pending.length === 0) confirmed = get().settings;
      proxySaving++;
      display();
      const task = queue.then(async () => {
        const revision = remoteRevision;
        const order = ++requestOrder;
        try {
          const result = await api.saveProxyProfile(captured);
          if (revision === remoteRevision && order >= appliedOrder) {
            confirmed = result.settings;
            appliedOrder = order;
          }
          return result;
        } finally {
          proxySaving--;
          display();
        }
      });
      // Native field persistence uses its ordered writer, which ends before
      // OS access. A Keychain prompt must not stall unrelated preference IPC.
      return task;
    },
    // The server selects the saved body. Do not optimistically apply a stale UI copy.
    applyProfile: (request) =>
      isTauri() ? commit({}, false, structuredClone(request)) : Promise.resolve(false),

    reset: async () => {
      const defaults = get().info?.defaultSettings ?? createDefaultSettings(get().info?.os);
      if (await commit(defaults, true)) toast(i18n.t("toast.reset"), "success");
    },

    applyRemote: (settings) => {
      remoteRevision++;
      confirmed = settings;
      display();
    },
  };
});

export const settingsStore = useSettings;
