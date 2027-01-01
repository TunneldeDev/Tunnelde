import { ConfirmDialogHost } from "@/components/ui/overlay/ConfirmDialogHost";

import { useState } from "react";

import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/form/Button";

import { ConnectDialog } from "@/features/connect/ConnectDialog";
import { ConnectionMethodsDialog } from "@/features/connect/methods/ConnectionMethodsDialog";

import { Dialog } from "@/components/ui/overlay/Dialog";

import { Field, Input } from "@/components/ui/form/Field";

import type { Group } from "@/lib/api/types";

import { useDialogs } from "@/store/ui/dialogs";

import { useHosts } from "@/store/hosts/hosts";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";

function GroupDialog({
  group,
  scope,
  parentId,
  onCreated,
  onClose,
}: {
  group: Group | null;
  scope?: "forwarding";
  parentId?: string;
  onCreated?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(group?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (saving) return;
    const value = name.trim();
    if (!value) {
      setError(t("error.required"));
      return;
    }
    setSaving(true);
    const store = scope === "forwarding" ? useForwardingHosts.getState() : useHosts.getState();
    const ok = group
      ? await store.renameGroup(group.id, value)
      : await store.createGroup(value, parentId);
    setSaving(false);
    if (ok) {
      if (!group) onCreated?.();
      onClose();
    }
  };

  return (
    <Dialog
      open
      title={group ? t("group.editTitle") : t("group.newTitle")}
      closeLabel={t("common.close")}
      onClose={onClose}
      dismissible={!saving}
      width={380}
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" disabled={saving} onClick={() => void submit()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <Field label={t("group.name")} error={error} htmlFor="group-name">
        <Input
          id="group-name"
          autoFocus
          value={name}
          placeholder={t("group.namePlaceholder")}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && !event.repeat) {
              event.preventDefault();
              void submit();
            }
          }}
        />
      </Field>
    </Dialog>
  );
}

export function DialogHost() {
  const dialog = useDialogs((state) => state.dialog);
  const close = useDialogs((state) => state.close);

  switch (dialog.kind) {
    case "connectionMethods":
      return <ConnectionMethodsDialog onClose={close} />;
    case "group":
      return (
        <GroupDialog
          key={`${dialog.scope ?? "main"}:${dialog.group?.id ?? dialog.parentId ?? "new"}`}
          group={dialog.group}
          scope={dialog.scope}
          parentId={dialog.parentId}
          onCreated={dialog.onCreated}
          onClose={close}
        />
      );
    case "connect":
      return (
        <ConnectDialog
          key={`${dialog.host.id}:${dialog.intent}`}
          host={dialog.host}
          after={dialog.after}
          intent={dialog.intent}
          initialError={dialog.error}
          onClose={close}
        />
      );
    case "confirm":
      return <ConfirmDialogHost />;
    default:
      return null;
  }
}
