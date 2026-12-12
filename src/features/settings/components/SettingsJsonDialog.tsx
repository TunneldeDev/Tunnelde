import { useRef, useState } from "react";
import { Braces } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Textarea } from "@/components/ui/form/Field";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { sameSettings } from "@/lib/prefs/profiles";
import { presentError } from "@/lib/api/errors";
import type { Settings, SettingsPatch } from "@/lib/api/types";
import type { SettingsPageServices } from "../runtime/settingsPageServices";

export function SettingsJsonDialog({
  services,
  settings,
}: {
  services: SettingsPageServices;
  settings: Settings;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = services.useViewState("settings:jsonOpen", false);
  const [draft, setDraft] = services.useViewState<string | null>("settings:jsonDraft", null);
  const [baseline, setBaseline] = services.useViewState<Record<string, unknown> | null>(
    "settings:jsonBaseline",
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const close = () => {
    if (!lock.current) setOpen(false);
  };
  const apply = async () => {
    if (lock.current) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(draft ?? "{}");
    } catch {
      setError(t("settings.jsonInvalid"));
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      setError(t("settings.jsonObjectRequired"));
      return;
    }
    const entries = Object.entries(parsed);
    if (entries.some(([key]) => !baseline || !Object.hasOwn(baseline, key))) {
      setError(t("settings.jsonUnknownKey"));
      return;
    }
    const patch = Object.fromEntries(
      entries.filter(([key, value]) => !sameSettings(value, baseline?.[key])),
    ) as SettingsPatch;
    lock.current = true;
    setSaving(true);
    setError(null);
    try {
      if (Object.keys(patch).length && !(await services.updateJson(patch))) {
        setError(t("settings.jsonSaveFailed"));
        return;
      }
      setDraft(null);
      setBaseline(null);
      setOpen(false);
    } catch (error) {
      setError(presentError(error));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };
  return (
    <>
      <Button
        size="sm"
        leading={<Braces size={14} />}
        onClick={() => {
          if (draft === null || baseline === null) {
            const snapshot = Object.fromEntries(
              Object.entries(settings).filter(
                ([key]) => key !== "skippedVersion" && key !== "lastUpdateCheck",
              ),
            );
            setBaseline(snapshot);
            setDraft(JSON.stringify(snapshot, null, 2));
          }
          setError(null);
          setOpen(true);
        }}
      >
        {t("settings.openJson")}
      </Button>
      <Dialog
        open={open}
        title={t("settings.jsonTitle")}
        closeLabel={t("common.close")}
        onClose={close}
        dismissible={!saving}
        width={820}
        footer={
          <>
            <Button variant="ghost" disabled={saving} onClick={close}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" disabled={saving} onClick={() => void apply()}>
              {t(saving ? "settings.saving" : "common.apply")}
            </Button>
          </>
        }
      >
        <p className="settings-hint">{t("settings.jsonHint")}</p>
        <Textarea
          className="settings-json-editor td-code-editor"
          aria-label={t("settings.jsonTitle")}
          spellCheck={false}
          rows={24}
          value={draft ?? ""}
          disabled={saving}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
        />
        {error ? (
          <p className="settings-message is-error" role="alert">
            {error}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}
