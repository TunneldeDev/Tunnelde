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
  const [kind, setKind] = useState<"confirm" | "tall" | "file-conflict" | null>(null);
  const [choice, setChoice] = useState("");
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
      <button onClick={() => setKind("file-conflict")}>Open file conflict</button>
      {kind === "file-conflict" ? (
        <ConfirmDialog
          title={i18n.t("sftp.overwriteTitle")}
          body={i18n.t("sftp.overwriteBody", {
            path: "/srv/" + "nested-destination-".repeat(18),
            names: "snapshot_".repeat(20) + ".tar.gz, config.json, logs",
            conflicts: 3,
            remaining: 7,
          })}
          confirmLabel={i18n.t("sftp.overwrite")}
          alternative={{
            label: i18n.t("sftp.skipExisting"),
            onSelect: () => setChoice("skip"),
          }}
          danger
          focusCancel
          onConfirm={() => setChoice("replace")}
          onClose={() => setKind(null)}
        />
      ) : null}
      <output>{choice}</output>
      {kind === "tall" ? <TallDialog onClose={() => setKind(null)} /> : null}
    </>
  );
}

await setLanguage(
  new URLSearchParams(window.location.search).has("file-conflict") ? "de-DE" : "fr-FR",
);
createRoot(document.getElementById("root")!).render(<Scene />);
