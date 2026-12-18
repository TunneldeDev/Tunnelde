import { Braces } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { notifyError } from "@/lib/api/errors";
import type { SettingsPageServices } from "../runtime/settingsPageServices";

export function SettingsJsonButton({ services }: { services: SettingsPageServices }) {
  const { t } = useTranslation();
  return (
    <Button
      size="sm"
      leading={<Braces size={14} />}
      onClick={() => void services.openJson().catch(notifyError)}
    >
      {t("settings.openJson")}
    </Button>
  );
}
