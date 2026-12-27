import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import type { PluginApplicationIcon, PluginInfo } from "@/lib/api/types";
import { api, isTauri } from "@/lib/api/ipc";
import { useSettings } from "@/store/preferences/settings";

function IconPreview({ plugin, icon }: { plugin: PluginInfo; icon: PluginApplicationIcon }) {
  const [source, setSource] = useState<string>();
  useEffect(() => {
    let active = true;
    if (!isTauri()) return () => undefined;
    void api
      .pluginApplicationIcon(plugin.id, icon.id)
      .then((value) => {
        if (active) setSource(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [plugin.id, icon.id]);
  return source ? <img src={source} width={32} height={32} alt="" draggable={false} /> : null;
}

export function PluginApplicationIcons({
  plugin,
  disabled,
}: {
  plugin: PluginInfo;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const selected = useSettings((state) => state.settings.applicationIcon);
  return (
    <section className="plugin-detail__themes" aria-label={t("settings.applicationIcon")}>
      <h2>{t("settings.applicationIcon")}</h2>
      <div className="plugin-theme-list">
        {(plugin.applicationIcons ?? []).map((icon) => {
          const id = `${plugin.id}:${icon.id}`;
          const active = selected === id;
          return (
            <article className="plugin-theme" key={icon.id} aria-label={icon.name}>
              <div className="settings-actions" aria-hidden="true">
                <IconPreview plugin={plugin} icon={icon} />
              </div>
              <h3>{icon.name}</h3>
              <Button
                size="sm"
                variant={active ? "ghost" : "primary"}
                disabled={disabled || active}
                leading={active ? <Check size={13} /> : undefined}
                aria-pressed={active}
                onClick={() => void useSettings.getState().update({ applicationIcon: id })}
              >
                {t(active ? "plugins.themeApplied" : "applicationIcons.apply")}
              </Button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
