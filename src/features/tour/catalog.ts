import {
  Activity,
  Blocks,
  Compass,
  FolderOpen,
  HardDrive,
  Monitor,
  Network,
  Server,
  Settings,
  ShieldCheck,
  SquareTerminal,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import type { ParseKeys, TFunction } from "i18next";
import type en from "@/i18n/en-US.json";
import type { SettingsSection } from "@/store/workspace/navigation";

export type ChapterId = keyof typeof en.tour.chapters;
export type StepId = keyof typeof en.tour.steps;
export type TourSidebar = "hosts" | "forwarding" | "plugins" | "tasks";
type Destination =
  | { sidebar: TourSidebar }
  | { settings: SettingsSection }
  | { protocol: "ssh" | "rdp" | "vnc" | "telnet" };

export interface TourStep {
  id: StepId;
  path: ParseKeys[];
  target: string;
  fallback?: string[];
  destination?: Destination;
  /** Reuse an already mounted view if the user has exactly one matching tab. */
  tab?: "terminal" | "sftp" | "forwardingHost" | "welcome" | "sidebar";
  prerequisite?: "host" | "session" | "forward";
  keywords?: string;
}
export interface Chapter {
  id: ChapterId;
  icon: LucideIcon;
  steps: TourStep[];
}

const activity = '[data-tour="activity"]';
const hosts = '[data-panel-trigger="hosts"]';
const sshHost = '[data-tour="ssh-host"]';
const tabs = ".pane.is-active .pane__tabs";
const files = '[data-tour="files"]:enabled';
const forwarding = '[data-panel-trigger="forwarding"]';
const importHost = '[data-tour="import-forward"]';
const rules = [".forwarding-panel__host-button", importHost, forwarding];
const hostEntry = [sshHost, ".hosts-sidebar__add", hosts];
const onHost = { sidebar: "hosts" } as const;
const forward = { sidebar: "forwarding" } as const;
const plugins = { sidebar: "plugins" } as const;
const market = '.plugins-sidebar [data-scope="market"]';
const pluginEntry = ['[data-panel-trigger="plugins"]'];

function form(
  id: StepId,
  protocol: Extract<Destination, { protocol: string }>["protocol"],
  label: ParseKeys,
  target: string,
  keywords?: string,
): TourStep {
  return {
    id,
    path: ["sidebar.hosts", "sidebar.newHost", label],
    destination: { protocol },
    target,
    fallback: [".hosts-sidebar__add", hosts],
    keywords,
  };
}

function setting(
  id: StepId,
  settings: SettingsSection,
  path: ParseKeys[],
  target?: string,
  keywords?: string,
): TourStep {
  const section = `[data-settings-destination="${settings}"]`;
  return {
    id,
    path: ["nav.settings", ...path],
    destination: { settings },
    target: target ?? section,
    fallback: [...(target ? [section] : []), ".activitybar__settings"],
    keywords,
  };
}

// Targets are built-in controls. Never select by localized text, host name or list order.
export const chapters: Chapter[] = [
  {
    id: "workspace",
    icon: Compass,
    steps: [
      { id: "activity", path: ["nav.workspace"], target: activity },
      {
        id: "palette",
        path: ["palette.title", "quickMenu.commandPalette"],
        target: '[data-tour="palette"]',
        fallback: [".activitybar__settings", activity],
        keywords: "F1 quick access",
      },
      {
        id: "tabs",
        path: ["nav.workspace", "tab.actions"],
        target: tabs,
        fallback: [".pane__tabs"],
      },
      {
        id: "panels",
        path: ["nav.workspace", "sidebar.hosts"],
        target: hosts,
        fallback: [activity],
      },
      {
        id: "quickConnect",
        path: ["nav.welcome", "connectionMethods.title"],
        tab: "welcome",
        target: '[data-tour="quick-connect"]',
        fallback: ['[data-tour="palette"]', ".activitybar__settings"],
        keywords: "SSH RDP VNC serial Telnet",
      },
    ],
  },
  {
    id: "hosts",
    icon: Server,
    steps: [
      {
        id: "addHost",
        path: ["sidebar.hosts", "hostTransfer.addMenu"],
        target: ".hosts-sidebar__add",
        fallback: [hosts],
        destination: onHost,
        keywords: "OpenSSH ~/.ssh/config",
      },
      {
        id: "groups",
        path: ["sidebar.hosts", "sidebar.newGroup"],
        target: '[data-tour="groups"]',
        fallback: [hosts],
        destination: onHost,
      },
      {
        id: "filterHosts",
        path: ["sidebar.hosts", "sidebar.search"],
        target: ".host-search",
        fallback: [hosts],
        destination: onHost,
      },
      {
        id: "exportHosts",
        path: ["sidebar.hosts", "hostTransfer.exportTitle"],
        target: '[data-tour="export-hosts"]:enabled',
        fallback: [".hosts-sidebar__add", hosts],
        prerequisite: "host",
        destination: onHost,
      },
    ],
  },
  {
    id: "ssh",
    icon: Terminal,
    steps: [
      form("sshAddress", "ssh", "host.address", '[id$="host-address"]'),
      form("auth", "ssh", "host.authMethod", '[id$="host-auth"]', "SSH key credentials"),
      form(
        "jump",
        "ssh",
        "network.route",
        'details:has(> [data-tour="route"])',
        "ProxyJump bastion",
      ),
      form("save", "ssh", "host.saveConnect", ".host-editor__save", "SSH fingerprint"),
    ],
  },
  {
    id: "desktop",
    icon: Monitor,
    steps: [
      form("rdp", "rdp", "host.protocol", ".host-form__protocol", "remote desktop mstsc"),
      form("display", "rdp", "rdp.advancedSettings", 'details:has(> [data-tour="rdp-display"])'),
      form("vnc", "vnc", "host.protocol", ".host-form__protocol"),
      form("legacy", "telnet", "host.protocol", ".host-form__protocol", "serial COM tty"),
      setting(
        "clients",
        "network",
        ["network.title", "connectionClients.title"],
        "#settings-network-clients",
      ),
    ],
  },
  {
    id: "terminal",
    icon: SquareTerminal,
    steps: [
      {
        id: "shell",
        path: ["sidebar.hosts", "terminal.connect"],
        destination: onHost,
        target: sshHost,
        fallback: [".hosts-sidebar__add", hosts],
        prerequisite: "host",
        keywords: "SSH shell",
      },
      {
        id: "history",
        path: ["settings.terminal", "history.title"],
        destination: onHost,
        tab: "terminal",
        target: '[data-tour="history"]:enabled',
        fallback: hostEntry,
        prerequisite: "session",
      },
      {
        id: "alias",
        path: ["settings.terminal", "tab.renameTerminal"],
        target: tabs,
        fallback: [".pane__tabs"],
      },
      {
        id: "sessions",
        path: ["connections.title", "connections.reconnect"],
        target: '[data-panel-trigger="connections"]',
        fallback: [".connection-panel", hosts],
      },
      setting(
        "clipboard",
        "terminal",
        ["settings.terminal", "settings.groups.clipboard"],
        '[data-setting="terminalCopyOnSelect"]',
        "OSC 52",
      ),
    ],
  },
  {
    id: "files",
    icon: FolderOpen,
    steps: [
      {
        id: "browse",
        path: ["sidebar.hosts", "sftp.title"],
        destination: onHost,
        tab: "terminal",
        target: files,
        fallback: hostEntry,
        prerequisite: "host",
      },
      {
        id: "transfer",
        path: ["sftp.title", "sftp.transfers"],
        destination: onHost,
        tab: "sftp",
        target: '[data-tour="transfer"]',
        fallback: [".sftp-pane__path", files, ...hostEntry],
        prerequisite: "session",
      },
      {
        id: "favorite",
        path: ["sftp.title", "sftp.directoryFavorites"],
        destination: onHost,
        tab: "sftp",
        target: ".sftp-path__favorites-trigger",
        fallback: [files, ...hostEntry],
        prerequisite: "session",
      },
      {
        id: "edit",
        path: ["sftp.title", "sftp.edit"],
        destination: onHost,
        tab: "sftp",
        target: ".sftp-pane__body",
        fallback: [files, ...hostEntry],
        prerequisite: "session",
      },
      {
        id: "tasks",
        path: ["tasks.title"],
        target: ".background-panel__toolbar",
        destination: { sidebar: "tasks" },
        fallback: ['[data-panel-trigger="tasks"]'],
      },
      setting(
        "limits",
        "files",
        ["settings.files", "settings.groups.transfers"],
        '[data-setting="transferUploadLimitKib"]',
        "SFTP",
      ),
    ],
  },
  {
    id: "monitor",
    icon: Activity,
    steps: [
      {
        id: "overview",
        path: ["sidebar.hosts", "serverOverview.title"],
        destination: onHost,
        target: '[data-tour="overview"]',
        fallback: [hosts],
      },
      {
        id: "metrics",
        path: ["sidebar.hosts", "monitor.open"],
        destination: onHost,
        tab: "terminal",
        target: '[data-tour="monitor"]:enabled',
        fallback: hostEntry,
        prerequisite: "host",
      },
      {
        id: "processes",
        path: ["settings.terminal", "processes.title"],
        destination: onHost,
        tab: "terminal",
        target: '[data-tour="processes"]:enabled',
        fallback: hostEntry,
        prerequisite: "session",
        keywords: "PID TCP UDP",
      },
      {
        id: "batch",
        path: ["sidebar.hosts", "serverOverview.title", "batchCommand.title"],
        tab: "sidebar",
        destination: onHost,
        target: '[data-tour="batch"]',
        fallback: ['[data-tour="overview"]', hosts],
      },
    ],
  },
  {
    id: "forward",
    icon: Network,
    steps: [
      {
        id: "forwardHost",
        path: ["forward.panelTitle", "forward.importSshHost"],
        target: importHost,
        fallback: [forwarding],
        destination: forward,
      },
      {
        id: "local",
        path: ["forward.panelTitle", "forward.add", "forward.localPurpose"],
        tab: "forwardingHost",
        target: '.forward-direction__choice:has(input[value="local"]), [data-tour="add-forward"]',
        fallback: rules,
        destination: forward,
        prerequisite: "forward",
        keywords: "SSH -L",
      },
      {
        id: "remote",
        path: ["forward.panelTitle", "forward.add", "forward.remotePurpose"],
        tab: "forwardingHost",
        target: '.forward-direction__choice:has(input[value="remote"]), [data-tour="add-forward"]',
        fallback: rules,
        destination: forward,
        prerequisite: "forward",
        keywords: "SSH -R",
      },
      {
        id: "runRules",
        path: ["forward.panelTitle", "forward.start"],
        tab: "forwardingHost",
        target: ".forwarding__group-actions",
        fallback: ['[data-tour="add-forward"]', ".forward-editor", ...rules],
        destination: forward,
        prerequisite: "forward",
      },
      {
        id: "proxy",
        path: ["forward.panelTitle", "proxy.title", "proxy.addGroup"],
        tab: "forwardingHost",
        target: '[data-tour="add-proxy"]',
        fallback: rules,
        destination: forward,
        prerequisite: "forward",
        keywords: "SOCKS5 HTTP",
      },
    ],
  },
  {
    id: "plugins",
    icon: Blocks,
    steps: [
      {
        id: "market",
        path: ["settings.plugins", "plugins.marketplace", "plugins.search"],
        target: market,
        destination: plugins,
        fallback: pluginEntry,
        keywords: "extensions",
      },
      {
        id: "installed",
        path: ["settings.plugins", "plugins.installedTab"],
        target: '.plugins-sidebar [data-scope="installed"]',
        destination: plugins,
        fallback: pluginEntry,
      },
      {
        id: "assistants",
        path: ["settings.plugins", "plugins.marketplace"],
        target: market,
        destination: plugins,
        fallback: pluginEntry,
        keywords: "AI assistant",
      },
      {
        id: "mounts",
        path: ["settings.plugins", "plugins.marketplace"],
        target: market,
        destination: plugins,
        fallback: pluginEntry,
        keywords: "SSHFS FUSE",
      },
      setting(
        "permissions",
        "plugins",
        ["settings.plugins", "pluginSecurity.title"],
        "#settings-plugin-security",
      ),
    ],
  },
  {
    id: "security",
    icon: ShieldCheck,
    steps: [
      setting(
        "trusted",
        "security",
        ["appSecurity.title", "settings.knownHosts"],
        "#settings-security-known-hosts",
        "known_hosts known hosts trusted hosts TLS",
      ),
      setting(
        "vault",
        "security",
        ["appSecurity.title", "appSecurity.storage"],
        "#settings-security-storage",
      ),
      setting(
        "lock",
        "security",
        ["appSecurity.title", "appSecurity.protection"],
        "#settings-security-protection",
      ),
      setting(
        "totp",
        "security",
        ["appSecurity.title", "appSecurity.totp"],
        "#settings-security-totp",
        "2FA MFA",
      ),
    ],
  },
  {
    id: "settings",
    icon: Settings,
    steps: [
      setting("preferences", "general", ["settings.search"], ".settings-toolbar"),
      setting(
        "background",
        "general",
        ["settings.general", "settings.releaseWebviewInTray"],
        '[data-setting="releaseWebviewInTray"]',
        "WebView tray",
      ),
      setting(
        "lightweight",
        "general",
        ["settings.general", "settings.lightweightMode"],
        '[data-setting="lightweightMode"]',
      ),
      setting(
        "appearance",
        "appearance",
        ["settings.appearance", "settings.theme"],
        '[data-setting="theme"]',
      ),
      setting(
        "shortcuts",
        "shortcuts",
        ["shortcuts.title", "shortcuts.preview.title"],
        ".shortcut-inspector",
      ),
      setting(
        "network",
        "network",
        ["network.title", "network.default"],
        "#settings-network-default",
      ),
      setting("habits", "habits", ["habits.title"], ".habits-settings__categories"),
    ],
  },
  {
    id: "maintenance",
    icon: HardDrive,
    steps: [
      setting("profiles", "general", ["profiles.title"], ".settings-profiles"),
      setting(
        "backup",
        "general",
        ["profiles.title", "backup.title"],
        '[data-tour="backup"]',
        "WebDAV S3",
      ),
      setting(
        "storage",
        "advanced",
        ["settings.advanced", "storage.title"],
        '[data-settings-group="storage"]',
      ),
      {
        id: "output",
        path: ["output.title"],
        target: '[data-panel-trigger="output"]',
        fallback: ['[data-tour="palette"]'],
      },
      setting("updates", "updates", ["settings.updatesSection"], ".settings-update"),
    ],
  },
];

export const steps = chapters.flatMap((chapter) =>
  chapter.steps.map((step, index) => ({ ...step, chapter, index })),
);
export type Lesson = (typeof steps)[number];

export function pathLabel(step: TourStep, t: TFunction) {
  return step.path.map((key) => t(key)).join("  ›  ");
}
