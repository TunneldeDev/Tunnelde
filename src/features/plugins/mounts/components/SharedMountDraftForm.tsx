import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import type {
  MountEntry,
  MountGroup,
  MountRule,
} from "@/lib/extensions/contracts/mounts/configuration";
import { useTranslation } from "react-i18next";

export type MountDraft =
  { type: "group"; entry: MountEntry<MountGroup> } | { type: "rule"; entry: MountEntry<MountRule> };

export function SharedMountDraftForm({
  draft,
  locked,
  setDraft,
  save,
}: {
  draft: MountDraft;
  locked: boolean;
  setDraft: (draft: MountDraft | undefined) => void;
  save: () => void;
}) {
  const { t } = useTranslation();

  return (
    <form
      className="shared-mounts__group"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Field label={t("mounts.shared.name")}>
        <Input
          required
          maxLength={120}
          value={draft.entry.value.name}
          onChange={(event) => {
            const name = event.target.value;
            setDraft(
              draft.type === "group"
                ? { ...draft, entry: { ...draft.entry, value: { ...draft.entry.value, name } } }
                : { ...draft, entry: { ...draft.entry, value: { ...draft.entry.value, name } } },
            );
          }}
        />
      </Field>
      {draft.type === "group" ? (
        <label>
          <input
            type="checkbox"
            checked={draft.entry.value.autoReconnect}
            onChange={(event) =>
              setDraft({
                ...draft,
                entry: {
                  ...draft.entry,
                  value: { ...draft.entry.value, autoReconnect: event.target.checked },
                },
              })
            }
          />{" "}
          {t("mounts.shared.autoReconnect")}
        </label>
      ) : (
        <>
          <Field label={t("mounts.shared.remotePath")}>
            <Input
              required
              value={draft.entry.value.remotePath}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  entry: {
                    ...draft.entry,
                    value: { ...draft.entry.value, remotePath: event.target.value },
                  },
                })
              }
            />
          </Field>
          <Field label={t("mounts.shared.mountPoint")}>
            <Input
              required
              value={draft.entry.value.mountPoint}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  entry: {
                    ...draft.entry,
                    value: { ...draft.entry.value, mountPoint: event.target.value },
                  },
                })
              }
            />
          </Field>
          <label>
            <input
              type="checkbox"
              checked={draft.entry.value.readOnly}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  entry: {
                    ...draft.entry,
                    value: { ...draft.entry.value, readOnly: event.target.checked },
                  },
                })
              }
            />{" "}
            {t("mounts.shared.readOnly")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.entry.value.autoMount}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  entry: {
                    ...draft.entry,
                    value: { ...draft.entry.value, autoMount: event.target.checked },
                  },
                })
              }
            />{" "}
            {t("mounts.shared.autoMount")}
          </label>
        </>
      )}
      <div className="shared-mounts__actions">
        <Button type="submit" size="sm" disabled={locked}>
          {t("common.save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(undefined)}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}
