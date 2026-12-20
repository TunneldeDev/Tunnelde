import type { TFunction } from "i18next";
import type { SettingsSection } from "@/store/workspace/navigation";
import type { SettingsNavigationNode } from "./navigationTree";
import type { MessageKey } from "../catalog";

export function specialSettingsNavigation(
  section: SettingsSection,
  t: TFunction,
  select: (anchor: string) => void,
): SettingsNavigationNode[] | undefined {
  const entry = (id: string, label: MessageKey, children?: SettingsNavigationNode[]) => ({
    id,
    label: t(label),
    onSelect: () => select(id),
    children,
  });
  if (section === "network")
    return [
      entry("settings-network-default", "network.default"),
      entry("settings-network-profiles", "network.profiles"),
      entry("settings-network-features", "network.features", [
        entry("settings-network-plugins", "network.plugins"),
      ]),
      entry("settings-network-test", "network.test"),
      entry("settings-network-clients", "connectionClients.title"),
    ];
  if (section === "security")
    return [
      entry("settings-security-storage", "appSecurity.storage"),
      entry("settings-security-protection", "appSecurity.protection"),
      entry("settings-security-totp", "appSecurity.totp"),
      entry("settings-security-known-hosts", "settings.knownHosts"),
    ];
}
