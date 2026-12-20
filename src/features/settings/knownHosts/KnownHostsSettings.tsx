import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { KnownHostsModelScope } from "@/lib/panels/models/knownHostsModel";
import type { SettingsCall } from "../window/protocol";
import { KnownHostsList } from "./KnownHostsList";
import { createKnownHostsSource } from "./source";

export function KnownHostsSettings({
  client,
  expanded: reveal = false,
}: {
  client?: Parameters<typeof createKnownHostsSource>[0];
  expanded?: boolean;
}) {
  const { t } = useTranslation();
  const [source] = useState(() => createKnownHostsSource(client));
  const [expanded, setExpanded] = useState(false);
  const data = useStore(source.store);
  useEffect(() => (expanded ? source.retain() : undefined), [source, expanded]);
  return (
    <details
      id="settings-security-known-hosts"
      className="settings-preference-group settings-preference-group--collapsible"
      data-settings-group="known-hosts"
      open={reveal || undefined}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>
        <ChevronRight size={14} aria-hidden="true" />
        <h3 className="settings-preference-group__title">{t("settings.knownHosts")}</h3>
      </summary>
      <div className="settings-preference-group__body">
        <p className="settings-hint">{t("settings.knownHostsDescription")}</p>
        <KnownHostsModelScope value={{ ...data, refresh: source.refresh, forget: source.forget }}>
          <KnownHostsList active={expanded} />
        </KnownHostsModelScope>
      </div>
    </details>
  );
}

export function KnownHostsSettingsWindow({
  call,
  expanded,
}: {
  call: SettingsCall;
  expanded?: boolean;
}) {
  return (
    <KnownHostsSettings
      expanded={expanded}
      client={{
        knownHostsList: () => call("knownHosts_list"),
        knownHostsForget: (_host, _port, entry) =>
          entry
            ? call("knownHosts_forget", entry)
            : Promise.reject(new Error("panel.window.staleOwner")),
      }}
    />
  );
}
