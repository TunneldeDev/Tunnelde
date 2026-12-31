import type { TFunction, ParseKeys } from "i18next";
import type { Host, Settings, PluginInfo } from "@/lib/api/types";
import type { ShortcutCommand } from "@/lib/keyboard/registry";
import type { WorkspaceTab } from "@/store/workspace";
import { fileName, type EditorEntry } from "@/store/editors";
import type { SearchQuery } from "@/lib/search/query";
import { COMMAND_CATEGORIES } from "@/lib/search/definitions";
import { hostSearchFields } from "@/lib/hosts/query";
import { quickAccessCommandAction } from "../runtime/actions";
import {
  openQuickAccessHost,
  openQuickAccessTab,
  openQuickAccessMatch,
} from "../runtime/resultActions";
import { collectQuickAccessMatches } from "./matches";
import type { QuickAccessMode } from "./query";
import type { QuickAccessResult, QuickAccessCollection, SearchResult } from "./model";

function commandCategory(item: ShortcutCommand): keyof typeof COMMAND_CATEGORIES {
  if (item.plugin) return "Plugins";
  if (item.scope === "editor") return "Editor";
  if (item.id.startsWith("host.")) return "Hosts";
  if (item.id.startsWith("sidebar.forwarding")) return "Port Forwarding";
  if (["tab.", "pane.", "sidebar.", "panel."].some((prefix) => item.id.startsWith(prefix)))
    return "View";
  if (
    item.id.startsWith("theme.") ||
    item.id.startsWith("font.") ||
    item.id === "page.settings" ||
    item.id === "keyboard.shortcuts"
  )
    return "Preferences";
  return "Application";
}
export function buildQuickAccessResults({
  mode,
  definitions,
  t,
  settings,
  hosts,
  tabs,
  result,
  searchKey,
  path,
  entries,
  activeTabId,
  needle,
  sessionId,
  parsedQuery,
  plugins,
}: {
  mode: QuickAccessMode;
  definitions: ShortcutCommand[];
  t: TFunction;
  settings: Settings;
  hosts: Host[];
  tabs: WorkspaceTab[];
  result: SearchResult | null;
  searchKey: string;
  path: string | undefined;
  entries: Record<string, EditorEntry>;
  activeTabId: string | null;
  needle: string;
  sessionId: string | null;
  parsedQuery: SearchQuery;
  plugins: PluginInfo[];
}): QuickAccessCollection {
  if (mode === "commands")
    return {
      items: definitions
        .filter(
          (item) =>
            (item.scope === "workbench" ||
              (item.scope === "editor" && !!entries[activeTabId ?? ""])) &&
            item.id !== "palette.open",
        )
        .map((item) => {
          const category = commandCategory(item);
          const label = t(COMMAND_CATEGORIES[category]);
          return {
            id: item.id,
            fields: { plugin: item.plugin?.id, category: [category, label] },
            // Preserve raw and quoted English searches independently of the row detail.
            searchText: `Category: ${category}`,
            detail: label,
            title:
              item.title ??
              (item.id === "theme.cycle"
                ? `${t("settings.theme")}: ${t(settings.theme === "dark" ? "settings.themeDark" : settings.theme === "light" ? "settings.themeLight" : "settings.themeSystem")}`
                : t(item.label as ParseKeys, { number: item.id.slice(-1) })),
            run: quickAccessCommandAction(item, plugins, activeTabId),
          };
        }),
      limited: false,
    };
  if (mode === "hosts") {
    const connect = t("terminal.connect"),
      open = t("host.open");
    return {
      items: hosts.flatMap((host) => {
        const fields = hostSearchFields(host);
        return [
          {
            id: `host.connect.${host.id}`,
            title: `${connect} · ${host.name}`,
            detail: `${host.username}@${host.host}`,
            fields,
            run: () => openQuickAccessHost(host, true),
          },
          {
            id: `host.open.${host.id}`,
            title: `${open} · ${host.name}`,
            fields,
            run: () => openQuickAccessHost(host, false),
          },
        ];
      }),
      limited: false,
    };
  }
  const list: QuickAccessResult[] =
    mode === "files"
      ? tabs
          .filter((tab) => !tab.hidden)
          .map((tab) => ({
            id: `tab:${tab.id}`,
            title: tab.terminalAlias ?? tab.title,
            fileName: tab.kind === "editor" ? tab.title : undefined,
            filePath: entries[tab.id]?.path,
            detail: tab.terminalAlias
              ? `${t("palette.openTab")} · ${tab.title}`
              : t("palette.openTab"),
            run: () => openQuickAccessTab(tab),
          }))
      : [];
  const { matches, limited } = collectQuickAccessMatches({
    mode,
    result,
    searchKey,
    entries,
    needle,
    sessionId,
    path,
    parsedQuery,
  });
  for (const match of matches.slice(0, 100))
    list.push({
      id: `file:${match.path}:${match.line}`,
      title: mode === "content" ? match.preview : fileName(match.path),
      fileName: fileName(match.path),
      filePath: match.path,
      detail: `${match.path}${match.line ? `:${match.line}:${match.column}` : ""}`,
      run: () => openQuickAccessMatch(match, sessionId),
    });
  return { items: list, limited };
}
