import { openHostEditor } from "@/store/workspace/hostEditor";
import { useApplicationIcon } from "@/lib/prefs/applicationIcon";
import { BookOpen, Cable, Download, Plus, Settings as SettingsIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/form/Button";
import { bindingsFor, displayShortcut } from "@/lib/keyboard/registry";
import { useDialogs } from "@/store/ui/dialogs";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import { useWorkspace } from "@/store/workspace";
import { openTour } from "@/features/tour/state";
import { SshConfigImportDialog } from "./SshConfigImportDialog";

export function WelcomePage() {
  const { t } = useTranslation();
  const applicationIcon = useApplicationIcon();
  const [importing, setImporting] = useState(false);
  const openMethods = useDialogs((state) => state.openConnectionMethods);
  const openPage = useWorkspace((state) => state.openPage);
  const openHost = useWorkspace((state) => state.openHost);
  const hosts = useHosts((state) => state.hosts);
  const shortcuts = useSettings((state) => state.settings.keyboardShortcuts);
  const hints = (
    [
      ["host.new", "welcome.newHost"],
      ["page.settings", "welcome.settings"],
    ] as const
  ).flatMap(([command, label]) => {
    const binding = bindingsFor(command, shortcuts)[0];
    return binding ? [`${displayShortcut(binding)} ${t(label)}`] : [];
  });

  const recent = [...hosts]
    .filter((host) => host.lastUsedAt !== null)
    .sort((left, right) => (right.lastUsedAt ?? 0) - (left.lastUsedAt ?? 0))
    .slice(0, 4);

  return (
    <div className="page welcome">
      <div className="welcome__inner">
        <img
          className="welcome__mark"
          src={applicationIcon}
          width={84}
          height={84}
          alt=""
          draggable={false}
        />
        <h1 className="welcome__title">Tunnelde</h1>
        <p className="welcome__tagline">{t("app.tagline")}</p>

        <div className="welcome__actions">
          <Button variant="primary" leading={<Plus size={14} />} onClick={() => openHostEditor()}>
            {t("welcome.newHost")}
          </Button>
          <Button data-tour="quick-connect" leading={<Cable size={14} />} onClick={openMethods}>
            {t("connectionMethods.title")}
          </Button>
          <Button
            variant="secondary"
            leading={<SettingsIcon size={14} />}
            onClick={() => openPage("settings")}
          >
            {t("welcome.settings")}
          </Button>
        </div>

        <Button variant="ghost" leading={<BookOpen size={15} />} onClick={openTour}>
          {t("tour.title")}
        </Button>

        <div className="welcome__import">
          <p>{t("sshImport.welcome")}</p>
          <Button leading={<Download size={14} />} onClick={() => setImporting(true)}>
            {t("sshImport.action")}
          </Button>
        </div>

        {recent.length > 0 ? (
          <div className="welcome__recent">
            <h2 className="welcome__section">{t("welcome.recent")}</h2>
            <div className="welcome__chips">
              {recent.map((host) => (
                <button
                  key={host.id}
                  type="button"
                  className="td-chip"
                  onClick={() => openHost(host)}
                >
                  {host.name}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {hints.length > 0 ? <p className="welcome__hint">{hints.join(" · ")}</p> : null}
      </div>
      {importing ? <SshConfigImportDialog onClose={() => setImporting(false)} /> : null}
    </div>
  );
}
