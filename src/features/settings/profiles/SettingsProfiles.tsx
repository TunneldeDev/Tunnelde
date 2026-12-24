import { useMemo } from "react";
import { api, isTauri } from "@/lib/api/ipc";
import { requestBackup } from "@/lib/api/backup";
import { reviewHostBackup } from "@/lib/hosts/transfer";
import { portableSettings } from "@/lib/prefs/profiles";
import { useSettings } from "@/store/preferences/settings";
import { useSettingsProfiles } from "@/store/preferences/settingsProfiles";
import { useDialogs } from "@/store/ui/dialogs";
import { toast } from "@/store/ui/toasts";
import { useViewState, useBackgroundGuard } from "@/lib/session/workspace/viewState";
import {
  SettingsProfilesView,
  type SettingsProfilesServices,
} from "../components/SettingsProfilesView";
export const mainSettingsProfilesServices: SettingsProfilesServices = {
  useData() {
    const settings = useSettings((s) => s.settings);
    const snapshot = useMemo(() => portableSettings(settings), [settings]);
    const saving = useSettings((s) => s.saving);
    const { profiles, selectedId, revision, loading, busy, error } = useSettingsProfiles();
    const appDialogOpen = useDialogs((s) => s.dialog.kind !== "none");
    return {
      snapshot,
      saving,
      profiles,
      selectedId,
      revision,
      loading,
      busy,
      error,
      appDialogOpen,
      nativeAvailable: isTauri(),
    };
  },
  useViewState,
  useBusyGuard: useBackgroundGuard,
  readCurrent: () => ({
    saving: useSettings.getState().saving,
    busy: useSettingsProfiles.getState().busy,
    revision: useSettingsProfiles.getState().revision,
  }),
  load: () => useSettingsProfiles.getState().load(),
  refresh: () => useSettingsProfiles.getState().refresh(),
  save: (id, name, snapshot) => useSettingsProfiles.getState().save(id, name, snapshot),
  saveCurrent: (id, name) =>
    useSettingsProfiles
      .getState()
      .save(id, name, portableSettings(useSettings.getState().settings)),
  remove: (id) => useSettingsProfiles.getState().remove(id),
  apply: (request) => useSettings.getState().applyProfile(request),
  confirm: (options) => useDialogs.getState().confirm(options),
  importFile: () => api.importSettingsFile(),
  backup: requestBackup,
  reviewHosts: reviewHostBackup,
  exportFile: (name, snapshot) => api.exportSettingsFile(name, snapshot),
  notify: toast,
};
export function SettingsProfiles(props: { hasDraft: boolean; onApplied(): void }) {
  return <SettingsProfilesView {...props} services={mainSettingsProfilesServices} />;
}
