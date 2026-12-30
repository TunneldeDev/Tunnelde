import {
  bindingsFor,
  shortcutMatches,
  terminalAllowsCommand,
  type ShortcutCommand,
  type ShortcutOverrides,
} from "./registry";
import { shortcutRule, type ShortcutRules } from "./rules";

/** Data only. Both the settings projection and the dispatcher can build a plan
 * without importing actions, looking up a store or dispatching a DOM event. */
export type ShortcutKey = Parameters<typeof shortcutMatches>[0];
export interface ShortcutMatch {
  command: ShortcutCommand;
  binding: string;
}

export function matchingBindings(
  event: ShortcutKey,
  commands: readonly ShortcutCommand[],
  overrides: ShortcutOverrides,
  mac?: boolean,
): ShortcutMatch[] {
  return commands.flatMap((command) =>
    bindingsFor(command.id, overrides, mac, [command])
      .filter((key) => shortcutMatches(event, key))
      .map((binding) => ({ command, binding })),
  );
}

export function workbenchMatches(
  event: ShortcutKey,
  definitions: readonly ShortcutCommand[],
  settings: { keyboardShortcuts: ShortcutOverrides; shortcutRules: ShortcutRules },
  focus: { text: boolean; terminal: boolean },
  local: readonly ShortcutMatch[],
  mac?: boolean,
) {
  const { keyboardShortcuts, shortcutRules } = settings;
  const matches = matchingBindings(
    event,
    definitions.filter((command) => command.scope === "workbench"),
    keyboardShortcuts,
    mac,
  );
  const eligible = matches.filter(
    ({ command }) =>
      (!focus.text || focus.terminal || command.input) &&
      (!focus.terminal ||
        command.plugin?.command ||
        Object.keys(shortcutRules?.[command.id] ?? {}).some((binding) =>
          shortcutMatches(event, binding),
        ) ||
        terminalAllowsCommand(event, command.id, keyboardShortcuts)),
  );
  // Local providers own defaults (e.g. Ctrl+N creates a file). Explicit rules
  // and plugin conflicts opt into shared, ordered execution.
  const shared =
    eligible.some(
      (item) => item.command.plugin?.command || shortcutRules?.[item.command.id]?.[item.binding],
    ) ||
    local.some((item) => item.command.plugin || shortcutRules?.[item.command.id]?.[item.binding]);
  const localOnly = local.length > 0 && !shared;
  return {
    matches: localOnly ? [] : eligible,
    reserved: eligible.length < matches.length,
    localOnly:
      localOnly &&
      eligible.some(({ command }) => !local.some((item) => item.command.id === command.id)),
  };
}

/** Decide which alias owns each command before asking it to accept the key.
 * Stable ties preserve provider, registry and binding order. */
export function orderShortcuts<T extends ShortcutMatch>(
  matches: readonly T[],
  rules: ShortcutRules,
) {
  const seen = new Set<string>();
  return matches
    .map((match) => {
      const rule = shortcutRule(match.command, match.binding, rules);
      return {
        ...match,
        rule,
        consumes: rule.propagation !== "continue",
        stops: rule.propagation === "block",
      };
    })
    .sort((a, b) => b.rule.priority - a.rule.priority)
    .filter(({ command }) => {
      if (seen.has(command.id)) return false;
      seen.add(command.id);
      return true;
    });
}
