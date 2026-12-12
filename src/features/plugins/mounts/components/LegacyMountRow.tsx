import { Button } from "@/components/ui/form/Button";
import { Select } from "@/components/ui/form/Select";
import type { MountEntry, MountGroup } from "@/lib/extensions/contracts/mounts/configuration";
import { useState } from "react";
import { useTranslation } from "react-i18next";

interface LegacyMount {
  mount: { id: string; remotePath: string; mountPoint: string };
}

export function LegacyMountRow({
  mount,
  groups,
  disabled,
  convert,
}: {
  mount: LegacyMount["mount"];
  groups: MountEntry<MountGroup>[];
  disabled: boolean;
  convert: (group: MountEntry<MountGroup>) => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState("");
  const group = groups.find((g) => g.value.id === selected) ?? groups[0];
  return (
    <div className="shared-mounts__row">
      <div className="shared-mounts__paths">
        <code>{mount.remotePath}</code> → <code>{mount.mountPoint}</code>
      </div>
      {!disabled && group && (
        <div className="shared-mounts__actions">
          <Select
            label={t("mounts.shared.group")}
            value={group.value.id}
            options={groups.map((g) => ({ value: g.value.id, label: g.value.name }))}
            onChange={setSelected}
          />
          <Button size="sm" variant="secondary" onClick={() => convert(group)}>
            {t("mounts.shared.migrate")}
          </Button>
        </div>
      )}
    </div>
  );
}
