import { ArrowUpCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { matchingUpdateState, useUpdates } from "@/store/updates";
import { useSettings } from "@/store/preferences/settings";
import { useWorkspace } from "@/store/workspace";

/** Shown in the status bar while a newer release is waiting. */
export function UpdatePill() {
  const { t } = useTranslation();
  const settings = useSettings((value) => value.settings);
  const state = useUpdates((value) => matchingUpdateState(value.state, settings));
  const openPage = useWorkspace((value) => value.openPage);

  if (!state?.available || state.rollback || state.skipped || !state.version) {
    return null;
  }

  const label = t("updates.available", { version: state.version });
  return (
    <button
      type="button"
      className="statusbar__link statusbar__panel-button td-update-pill"
      aria-label={label}
      title={label}
      onClick={() => openPage("updates")}
    >
      <ArrowUpCircle size={14} strokeWidth={2.5} aria-hidden="true" />
      <span>{state.version}</span>
    </button>
  );
}
