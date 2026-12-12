import { useMemo } from "react";
import { useSettings } from "@/store/preferences/settings";
import { usePlugins } from "@/store/plugins";
import { useDialogs } from "@/store/ui/dialogs";
import { useShortcutConflicts } from "@/store/preferences/shortcutConflicts";
import { useViewState, useBackgroundGuard } from "@/lib/session/workspace/viewState";
import { shortcutCommands } from "@/lib/keyboard/registry";
import { toast } from "@/store/ui/toasts";
import i18n from "@/i18n/i18n";
import {
  KeyboardShortcutsView,
  type KeyboardShortcutsServices,
} from "../components/KeyboardShortcutsView";
import { changeShortcutSettings } from "../data/shortcutMutations";
const EMPTY = {};
export const mainKeyboardShortcutsServices: KeyboardShortcutsServices = {
  useData() {
    const plugins = usePlugins((s) => s.items);
    const definitions = useMemo(() => shortcutCommands(plugins), [plugins]);
    const settings = useSettings((s) => s.settings),
      saving = useSettings((s) => s.saving);
    const query = useShortcutConflicts((s) => s.query);
    const queryRequest = useShortcutConflicts((s) => s.request);
    return {
      plugins,
      definitions,
      overrides: settings.keyboardShortcuts ?? EMPTY,
      rules: settings.shortcutRules ?? EMPTY,
      showDetails: settings.showShortcutDetails ?? false,
      saving,
      query,
      queryRequest,
    };
  },
  useViewState,
  useBusyGuard: useBackgroundGuard,
  setQuery: (query, request) => {
    const owner = useShortcutConflicts.getState();
    if (request === owner.request) owner.search(query);
  },
  change: (change) => {
    const owner = useSettings.getState();
    if (owner.saving) return Promise.resolve(false);
    const patch = changeShortcutSettings(
      owner.settings,
      shortcutCommands(usePlugins.getState().items),
      change,
    );
    if (!patch) {
      toast(i18n.t("shortcuts.changed"), "error");
      return Promise.resolve(false);
    }
    return owner.update(patch);
  },
  confirm: (options) => useDialogs.getState().confirm(options),
};
export function KeyboardShortcuts() {
  return <KeyboardShortcutsView services={mainKeyboardShortcutsServices} />;
}
