import type { SearchFieldDefinition } from "./query";
import type { ParseKeys } from "i18next";

/** Published category tokens stay stable while their labels follow the app locale. */
export const COMMAND_CATEGORIES = {
  Application: "palette.categories.application",
  View: "palette.categories.view",
  Preferences: "palette.categories.preferences",
  Hosts: "palette.categories.hosts",
  Editor: "palette.categories.editor",
  Plugins: "palette.categories.plugins",
  "Port Forwarding": "palette.categories.portForwarding",
} as const satisfies Record<string, ParseKeys>;

function field(
  key: string,
  label = `searchUi.${key}`,
  values?: Record<string, string>,
): SearchFieldDefinition {
  return {
    key,
    label,
    ...(values && { values: Object.entries(values).map(([value, label]) => ({ value, label })) }),
  };
}

export const HOST_SEARCH_FIELDS = [
  field("tag"),
  field("is", "searchUi.status", {
    favorite: "searchUi.favorite",
    discovered: "hostSources.discovered",
    saved: "hosts.title",
  }),
  field("name"),
  field("host"),
  field("user"),
  field("port"),
  field("protocol", "host.protocol", {
    ssh: "SSH",
    vnc: "VNC",
    telnet: "Telnet",
    rdp: "RDP",
    serial: "connectionMethods.serial",
  }),
  field("source", "hostSources.source"),
  field("plugin"),
];

export const FORWARDING_HOST_SEARCH_FIELDS = [
  field("tag"),
  field("is", "searchUi.status", {
    favorite: "searchUi.favorite",
    running: "forward.running",
    stopped: "forward.stopped",
  }),
  field("name"),
  field("host"),
  field("user"),
  field("port"),
  field("group", "host.group"),
  field("rule", "forward.title"),
  field("protocol", "host.protocol", { ssh: "SSH" }),
];

export const FILE_SEARCH_FIELDS = [
  field("name"),
  field("ext", "searchUi.extension"),
  field("type", "searchUi.type", { file: "searchUi.file", folder: "searchUi.folder" }),
  field("is", "searchUi.status", { hidden: "searchUi.hidden" }),
  field("path"),
  field("size"),
  field("modified", "searchUi.date"),
];

export const CONNECTION_SEARCH_FIELDS = [
  field("type", "searchUi.type", {
    terminal: "connections.terminal",
    background: "connections.background",
    forwarding: "connections.forwarding",
    mounts: "connections.mounts",
  }),
  field("status", "searchUi.status", {
    connected: "connections.connected",
    disconnecting: "connections.disconnecting",
    failed: "connections.events.disconnectFailed",
    ended: "connections.ended",
  }),
  field("host", "connections.hostId"),
];

export const HISTORY_SEARCH_FIELDS = [field("command"), field("date")];
export const KNOWN_HOST_SEARCH_FIELDS = [field("host"), field("port"), field("algorithm")];
export const PROCESS_SEARCH_FIELDS = [
  field("port"),
  field("protocol", "host.protocol", { tcp: "TCP", udp: "UDP" }),
  field("name"),
  field("pid"),
  field("user"),
  field("group"),
  field("cpu"),
  field("memory"),
];
export const OUTPUT_SEARCH_FIELDS = [
  field(
    "level",
    "searchUi.level",
    Object.fromEntries(["ERROR", "WARN", "INFO", "DEBUG", "TRACE"].map((value) => [value, value])),
  ),
  field("domain"),
  field("plugin"),
  field("source", "searchUi.source", {
    application: "logs.diagnostic",
    operations: "logs.operations",
    runtime: "output.runtime",
  }),
];
export const CHAT_SEARCH_FIELDS = [
  field("name"),
  field("id"),
  field("is", "searchUi.status", { active: "searchUi.active" }),
  field("date"),
];
export const PLUGIN_SEARCH_FIELDS = [
  field("tag"),
  field("name"),
  field("id"),
  field("author"),
  field("status", "plugins.statusFilter", {
    enabled: "plugins.enabled",
    disabled: "plugins.disabled",
  }),
];
export const CONFIGURATION_SEARCH_FIELDS = [
  field("plugin"),
  field("group", "configuration.groupFilter"),
  field("id", "configuration.fieldFilter"),
  field("section", "searchUi.section", { plugins: "settings.plugins" }),
  field("is", "searchUi.status"),
];
export const COMMAND_SEARCH_FIELDS = [
  field("id"),
  field("category", "searchUi.category", COMMAND_CATEGORIES),
  field("plugin"),
];
export const QUICK_FILE_SEARCH_FIELDS = [
  field("name"),
  field("path"),
  field("ext", "searchUi.extension"),
];
export const QUICK_ACCESS_SEARCH_FIELDS = {
  commands: COMMAND_SEARCH_FIELDS,
  hosts: HOST_SEARCH_FIELDS,
  files: QUICK_FILE_SEARCH_FIELDS,
  content: QUICK_FILE_SEARCH_FIELDS,
};
export const SHORTCUT_SEARCH_FIELDS = [
  field("is", "searchUi.status", {
    conflict: "shortcuts.filters.conflict",
    modified: "shortcuts.filters.modified",
    unassigned: "shortcuts.filters.unassigned",
  }),
  field("source", "searchUi.source", {
    "built-in": "shortcuts.filters.builtin",
    plugin: "shortcuts.filters.plugins",
  }),
  field("plugins", "searchUi.plugin"),
  field("key", "searchUi.key"),
];
