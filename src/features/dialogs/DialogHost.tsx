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

import { HostDialog } from "./HostDialog";

function GroupDialog({ group, onClose }: { group: Group | null; onClose: () => void }) {
  const { t } = useTranslation();
  const createGroup = useHosts((state) => state.createGroup);
  const renameGroup = useHosts((state) => state.renameGroup);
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
    const ok = group ? await renameGroup(group.id, value) : await createGroup(value);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <Dialog
      open
      title={group ? t("group.editTitle") : t("group.newTitle")}
      closeLabel={t("common.close")}
      onClose={onClose}
      width={380}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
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
            if (event.key === "Enter") {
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
    case "host":
      return (
        <HostDialog
          key={dialog.host?.id ?? `new:${dialog.groupId ?? ""}`}
          host={dialog.host}
          groupId={dialog.groupId}
          section={dialog.section}
          onClose={close}
        />
      );
    case "group":
      return <GroupDialog key={dialog.group?.id ?? "new"} group={dialog.group} onClose={close} />;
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
