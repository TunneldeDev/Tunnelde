import "virtual:production-styles";
import "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import i18n, { setLanguage } from "@/i18n/i18n";
import { ConfirmDialog } from "@/components/ui/overlay/ConfirmDialog";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { Button } from "@/components/ui/form/Button";

const longProfileName = "production_connection_settings_backup_20261221.toml";

function TallDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog
      open
      title={i18n.t("processes.killTree")}
      closeLabel={i18n.t("common.close")}
      onClose={onClose}
      width={460}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {i18n.t("common.cancel")}
          </Button>
          <Button variant="danger" onClick={() => undefined}>
            {i18n.t("processes.killTree")}
          </Button>
        </>
      }
    >
      <div data-testid="tall-body-content">
        {Array.from({ length: 18 }, (_, index) => (
          <p className="dialog-text" key={index}>
            {i18n.t("processes.killTreeBody", {
              name: `${longProfileName}-${index}`,
              pid: 5000 + index,
            })}
          </p>
        ))}
      </div>
    </Dialog>
  );
}

function Scene() {
  const [kind, setKind] = useState<"confirm" | "tall" | null>(null);
  return (
    <>
      <button onClick={() => setKind("confirm")}>Open confirm dialog</button>
      <button onClick={() => setKind("tall")}>Open tall dialog</button>
      {kind === "confirm" ? (
        <ConfirmDialog
          title={i18n.t("profiles.deleteTitle", { name: longProfileName })}
          body={i18n.t("profiles.deleteConfirm")}
          confirmLabel={i18n.t("processes.killTree")}
          danger
          onConfirm={() => undefined}
          onClose={() => setKind(null)}
        />
      ) : null}
      {kind === "tall" ? <TallDialog onClose={() => setKind(null)} /> : null}
    </>
  );
}

await setLanguage("fr-FR");
createRoot(document.getElementById("root")!).render(<Scene />);
