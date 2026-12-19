import type { Settings } from "@/lib/api/types";
import { useSettings } from "@/store/preferences/settings";
import { usePlugins } from "@/store/plugins";
import { runWorkbenchCommand } from "./actions";
import {
  bindingsFor,
  isPrimaryCommaShortcut,
  isTextTarget,
  shortcutCommands,
  shortcutMatches,
  terminalAllowsCommand,
  type ShortcutCommand,
} from "./registry";

import { shortcutRule, type ShortcutRules } from "./rules";
export {
  shortcutRule,
  type ShortcutPropagation,
  type ShortcutRule,
  type ShortcutRules,
} from "./rules";
export interface ShortcutCandidate {
  command: ShortcutCommand;
  binding: string;
  run: () => boolean;
}
export interface ShortcutResult {
  handled: boolean;
  consumed: boolean;
}
export type ShortcutConfiguration = Pick<Settings, "keyboardShortcuts" | "shortcutRules"> & {
  mac?: boolean;
};
const COLLECTION = "tunnelde:collect-shortcuts";
const results = new WeakMap<KeyboardEvent, ShortcutResult>();

/** Only a real modal or an open menu may own the key. A disclosure button's
 * aria-expanded state is not a popup and must not suppress the page. */
function shortcutBlocked(event: KeyboardEvent): boolean {
  if (
    document.querySelector(
      "[role='dialog']:not([aria-modal='false']), [role='alertdialog'], .td-palette",
    )
  )
    return true;
  if (!(event.target instanceof Element)) return false;
  return !!event.target.closest("[role='menu'], .td-select__popup, [data-remote-desktop]");
}
const shortcutReleases = new WeakMap<Element, Set<string>>();
const physicalKey = (event: KeyboardEvent) => event.code || event.key.toLowerCase();
const terminalTarget = (event: KeyboardEvent) =>
  event
    .composedPath()
    .find(
      (target): target is Element =>
        target instanceof Element && target.classList.contains("terminal-host"),
    );

/** A consumed press must not leak a release into an enhanced terminal protocol. */
export function consumeShortcutRelease(event: KeyboardEvent): boolean {
  if (event.type !== "keyup") return false;
  const terminal = terminalTarget(event);
  return !!terminal && !!shortcutReleases.get(terminal)?.delete(physicalKey(event));
}
type Collector = { event: KeyboardEvent; candidates: ShortcutCandidate[] };

/** Synchronous acceptance is the success boundary: async work can fail later.
 * Do not replay keys into a shell after a failed network request. */
export function executeShortcutCandidates(
  event: KeyboardEvent,
  candidates: readonly ShortcutCandidate[],
  rules: ShortcutRules = {},
): ShortcutResult {
  let handled = false;
  let consumed = false;
  const seen = new Set<string>();
  const ordered = candidates
    .map((candidate, index) => ({
      ...candidate,
      index,
      rule: shortcutRule(candidate.command, candidate.binding, rules),
    }))
    .sort((a, b) => b.rule.priority - a.rule.priority || a.index - b.index);
  for (const candidate of ordered) {
    if (seen.has(candidate.command.id)) continue;
    seen.add(candidate.command.id);
    if (!candidate.run()) continue;
    handled = true;
    if (candidate.rule.propagation !== "continue") consumed = true;
    if (candidate.rule.propagation === "block") break;
  }
  if (consumed) {
    const terminal = terminalTarget(event);
    if (terminal) {
      let releases = shortcutReleases.get(terminal);
      if (!releases) shortcutReleases.set(terminal, (releases = new Set()));
      releases.add(physicalKey(event));
    }
    event.preventDefault();
    event.stopPropagation();
  }
  return { handled, consumed };
}

/** Scoped providers advertise only commands they can currently accept. */
export function bindShortcutProvider(
  element: HTMLElement,
  provide: (event: KeyboardEvent) => ShortcutCandidate[],
  route?: (event: KeyboardEvent) => unknown,
): () => void {
  const collect = (event: Event) => {
    const detail = (event as CustomEvent<Collector>).detail;
    detail.candidates.push(...provide(detail.event));
  };
  // Also works when a page is mounted outside AppShell (e.g. isolated previews).
  const fallback = (event: KeyboardEvent) => {
    if (route) route(event);
    else dispatchShortcuts(event, false);
  };
  element.addEventListener(COLLECTION, collect);
  element.addEventListener("keydown", fallback, true);
  return () => {
    element.removeEventListener(COLLECTION, collect);
    element.removeEventListener("keydown", fallback, true);
  };
}

export function scopedShortcutCandidates(
  event: KeyboardEvent,
  ids: readonly string[],
  run: (id: string) => boolean,
  overrides?: Settings["keyboardShortcuts"],
  mac?: boolean,
): ShortcutCandidate[] {
  const shortcuts = overrides ?? useSettings.getState().settings.keyboardShortcuts;
  return shortcutCommands(overrides ? [] : usePlugins.getState().items)
    .filter((command) => ids.includes(command.id))
    .flatMap((command) => {
      return bindingsFor(command.id, shortcuts, mac, [command])
        .filter((key) => shortcutMatches(event, key))
        .map((binding) => ({ command, binding, run: () => run(command.id) }));
    });
}

export function dispatchShortcuts(
  event: KeyboardEvent,
  includeWorkbench = true,
  configuration?: ShortcutConfiguration,
): ShortcutResult {
  const previous = results.get(event);
  if (previous) return previous;
  const empty = { handled: false, consumed: false };
  // Window capture runs before the recorder's input handler. Leave the event
  // untouched so the recorder can capture occupied bindings and handle Tab/Escape.
  if (
    event
      .composedPath()
      .some((target) => target instanceof Element && target.hasAttribute("data-shortcut-recorder"))
  )
    return empty;
  if (
    event.type !== "keydown" ||
    event.defaultPrevented ||
    ((event.isComposing || event.keyCode === 229) && !isPrimaryCommaShortcut(event)) ||
    event.getModifierState("AltGraph") ||
    shortcutBlocked(event)
  )
    return empty;
  if (event.type === "keydown") {
    const terminal = terminalTarget(event);
    if (terminal) shortcutReleases.get(terminal)?.delete(physicalKey(event));
  }
  const settings = configuration ?? useSettings.getState().settings;
  const definitions = shortcutCommands(configuration ? [] : usePlugins.getState().items);
  const candidates: ShortcutCandidate[] = [];
  const target = event.target;
  if (target instanceof Element)
    target.dispatchEvent(
      new CustomEvent<Collector>(COLLECTION, { bubbles: true, detail: { event, candidates } }),
    );
  const terminal = target instanceof Element && !!target.closest(".terminal-host");
  // Preserve automatic local ownership (Ctrl+N creates a file, not a host).
  // Explicit rules and plugin conflicts opt into shared, ordered execution.
  const localMatch = candidates.length > 0;
  const global = definitions.filter(
    (command) =>
      command.scope === "workbench" &&
      (!isTextTarget(target) || terminal || command.input) &&
      (!terminal ||
        command.plugin?.command ||
        Object.keys(settings.shortcutRules?.[command.id] ?? {}).some((binding) =>
          shortcutMatches(event, binding),
        ) ||
        terminalAllowsCommand(event, command.id, settings.keyboardShortcuts)),
  );
  const globalCandidates = global.flatMap((command) => {
    return bindingsFor(command.id, settings.keyboardShortcuts, configuration?.mac, definitions)
      .filter((key) => shortcutMatches(event, key))
      .map((binding) => ({ command, binding, run: () => runWorkbenchCommand(command.id) }));
  });
  const shared =
    globalCandidates.some(
      (item) =>
        item.command.plugin?.command || settings.shortcutRules?.[item.command.id]?.[item.binding],
    ) ||
    candidates.some(
      (item) => item.command.plugin || settings.shortcutRules?.[item.command.id]?.[item.binding],
    );
  if ((includeWorkbench || (!configuration && candidates.length > 0)) && (!localMatch || shared))
    candidates.push(...globalCandidates);
  const result = executeShortcutCandidates(event, candidates, settings.shortcutRules);
  results.set(event, result);
  return result;
}
