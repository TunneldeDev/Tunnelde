import {
  bindingsFor,
  displayShortcut,
  normalizeShortcut,
  shortcutConflict,
  shortcutFilter,
  type ShortcutCommand,
  type ShortcutOverrides,
} from "@/lib/keyboard/registry";
import { shortcutRule, type ShortcutRules } from "@/lib/keyboard/rules";

// Match the registry's platform-specific chord identity, including Mod and punctuation aliases.
const chord = (key: string) => displayShortcut(normalizeShortcut(key) ?? key);

export function indexShortcutRows(
  definitions: ShortcutCommand[],
  overrides: ShortcutOverrides,
  rules: ShortcutRules,
) {
  const byChord = new Map<string, ShortcutCommand[]>();
  const filterOverrides = { ...overrides };
  const commands = definitions.map((item) => {
    const keys = bindingsFor(item.id, overrides, undefined, [item]);
    // A rule-only edit also counts as modified, without changing the actual bindings.
    if (Object.hasOwn(rules, item.id)) filterOverrides[item.id] = keys;
    for (const id of new Set(keys.map(chord))) {
      const bucket = byChord.get(id);
      if (bucket) bucket.push(item);
      else byChord.set(id, [item]);
    }
    return { item, keys };
  });

  // Keep scope overlap and plugin semantics in the registry. Only commands sharing
  // a chord can conflict; don't materialize a copy of a large bucket for every row.
  const candidates = (key: string) => byChord.get(chord(key)) ?? [];
  const findConflict = (item: ShortcutCommand, key: string) =>
    candidates(key).find(
      (other) => other !== item && shortcutConflict(item.id, key, overrides, [item, other]),
    );
  const rows = commands.map(({ item, keys }) => {
    const conflicts = new Set(keys.filter((key) => findConflict(item, key)));
    const priority = Math.max(-1000, ...keys.map((key) => shortcutRule(item, key, rules).priority));
    return { item, keys, conflicts, priority };
  });
  const matches = (
    row: (typeof rows)[number],
    query: string,
    text: string,
    conflictSearch: boolean,
  ) => {
    const { item, conflicts } = row;
    if (!conflictSearch) return shortcutFilter(item, query, filterOverrides, [item], text);
    // @plugins can match either side, including a later peer on a different binding.
    // Test one pair at a time so a popular chord can short-circuit on the first match.
    return [...conflicts].some((key) =>
      candidates(key).some(
        (other) =>
          other !== item && shortcutFilter(item, query, filterOverrides, [item, other], text),
      ),
    );
  };
  return { rows, findConflict, matches };
}
