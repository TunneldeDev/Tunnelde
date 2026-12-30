export const numberedTabCommands = Array.from({ length: 9 }, (_, i) => `tab.focus${i + 1}`);
export const tabNavigationCommands = ["tab.next", "tab.previous", ...numberedTabCommands];
export const terminalWindowTabCommands = ["tab.close", ...tabNavigationCommands];

/** Each window supplies the visible tabs in the focused group, in display order. */
export function tabNavigationTarget(
  command: string,
  tabs: readonly string[],
  active: string | null,
): string | undefined {
  if (command === "tab.next" || command === "tab.previous") {
    if (!tabs.length) return;
    const step = command === "tab.previous" ? -1 : 1;
    return tabs[(tabs.indexOf(active ?? "") + step + tabs.length) % tabs.length];
  }
  return tabs[numberedTabCommands.indexOf(command)];
}
