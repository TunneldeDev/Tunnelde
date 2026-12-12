import { useForwardingActions } from "../runtime/actionScope";
import { useForwardingCaptureGuard } from "../runtime/useForwardingCaptureGuard";
import { usePanelViewState } from "@/lib/panels/state/viewState";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { presentError } from "@/lib/api/errors";
import type { ForwardGroup } from "../model/contract";

export function ForwardGroupDialog({
  group,
  hostId,
  onClose,
}: {
  group?: ForwardGroup;
  hostId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const actions = useForwardingActions();
  const nameId = useId();
  const [draft, setDraft] = usePanelViewState(
    "group-name",
    { hostId, groupId: group?.id ?? null, name: group?.name ?? "" },
    (value): value is { hostId: string; groupId: string | null; name: string } =>
      !!value &&
      typeof value === "object" &&
      "hostId" in value &&
      value.hostId === hostId &&
      "groupId" in value &&
      value.groupId === (group?.id ?? null) &&
      "name" in value &&
      typeof value.name === "string",
  );
  const name = draft.name;
  const [busy, setBusy] = useState(false);
  useForwardingCaptureGuard("group-admission", () => busy);
  const [error, setError] = useState<string | null>(null);
  const run = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await operation();
      onClose();
    } catch (cause) {
      setError(presentError(cause));
    } finally {
      setBusy(false);
      actions.refresh();
    }
  };
  return (
    <Dialog
      open
      title={t(group ? "forward.renameGroup" : "forward.addGroup")}
      closeLabel={t("common.close")}
      onClose={onClose}
      dismissible={!busy}
      width={400}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !name.trim()}
            onClick={() => void run(() => actions.saveGroup(hostId, name, group))}
          >
            {t("common.save")}
          </Button>
        </>
      }
    >
      <Field label={t("forward.groupName")} htmlFor={nameId}>
        <Input
          id={nameId}
          autoFocus
          maxLength={80}
          disabled={busy}
          value={name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229 &&
              name.trim()
            ) {
              event.preventDefault();
              void run(() => actions.saveGroup(hostId, name, group));
            }
          }}
        />
      </Field>
      {error && (
        <p className="td-field__error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
