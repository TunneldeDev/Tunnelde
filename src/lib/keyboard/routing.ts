import type { Settings } from "@/lib/api/types";
import { useSettings } from "@/store/preferences/settings";
import { usePlugins } from "@/store/plugins";
import { useWorkspace } from "@/store/workspace";
import { runWorkbenchCommand } from "./actions";
import { numberedTabCommands } from "./tabNavigation";
import { isPrimaryCommaShortcut, isTextTarget, shortcutCommands } from "./registry";
import { matchingBindings, orderShortcuts, workbenchMatches, type ShortcutMatch } from "./plan";
import type { ShortcutRules } from "./rules";
export {
  shortcutRule,
  type ShortcutPropagation,
  type ShortcutRule,
  type ShortcutRules,
} from "./rules";
export interface ShortcutCandidate extends ShortcutMatch {
  run: () => boolean;
}
export interface ShortcutResult {
  handled: boolean;
  consumed: boolean;
}
export type ShortcutConfiguration = Pick<Settings, "keyboardShortcuts" | "shortcutRules"> & {
  mac?: boolean;
  /** Detached views can dispatch only the commands their own window implements. */
  workbench?: { ids: readonly string[]; run: (id: string) => boolean };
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
// Closing or switching tabs can move focus to another terminal before keyup.
// Track the physical press across terminals in the same WebView.
type ShortcutPress = "release" | "hold" | "cycle";
const shortcutReleases = new Map<string, ShortcutPress>();
const clearReleases = () => shortcutReleases.clear();
const physicalKey = (event: KeyboardEvent) => event.code || event.key.toLowerCase();
const inTerminal = (path: EventTarget[]) =>
  path.some((target) => target instanceof Element && target.classList.contains("terminal-host"));
const closesTabOrPane = (id: string) => id === "tab.close" || id === "pane.close";
const cyclesTabs = (id: string) => id === "tab.next" || id === "tab.previous";

function bindWorkbenchAction(id: string, configuration?: ShortcutConfiguration) {
  if (configuration) return () => configuration.workbench?.run(id) ?? false;
  if (!closesTabOrPane(id)) return () => runWorkbenchCommand(id);
  // A higher-priority command on the same chord may have changed focus.
  const { activeId, activePaneId } = useWorkspace.getState();
  return () => {
    const current = useWorkspace.getState();
    if (activeId !== current.activeId || activePaneId !== current.activePaneId) return false;
    return runWorkbenchCommand(id);
  };
}

/** A consumed press must not leak a release into an enhanced terminal protocol. */
export function consumeShortcutRelease(event: KeyboardEvent): boolean {
  if (event.type !== "keyup") return false;
  return inTerminal(event.composedPath()) && shortcutReleases.delete(physicalKey(event));
}
type Collector = { event: KeyboardEvent; candidates: ShortcutCandidate[] };

/** Synchronous acceptance is the success boundary: async work can fail later.
 * Do not replay keys into a shell after a failed network request. */
export function executeShortcutCandidates(
  event: KeyboardEvent,
  candidates: readonly ShortcutCandidate[],
  rules: ShortcutRules = {},
): ShortcutResult {
  const key = physicalKey(event);
  const previous = event.repeat && shortcutReleases.get(key);
  if (
    previous === "hold" ||
    (previous === "cycle" && !candidates.some(({ command }) => cyclesTabs(command.id)))
  ) {
    event.preventDefault();
    event.stopPropagation();
    return { handled: true, consumed: true };
  }
  shortcutReleases.delete(key);
  let handled = false;
  let consumed = false;
  let press: ShortcutPress = "release";
  for (const candidate of orderShortcuts(candidates, rules)) {
    // A held close shortcut must not close the newly focused tab or pane.
    const repeatedClose = event.repeat && closesTabOrPane(candidate.command.id);
    if (repeatedClose || !candidate.run()) continue;
    handled = true;
    if (candidate.consumes) consumed = true;
    if (candidate.consumes) {
      if (closesTabOrPane(candidate.command.id) || numberedTabCommands.includes(candidate.command.id))
        press = "hold";
      else if (cyclesTabs(candidate.command.id) && press !== "hold") press = "cycle";
    }
    if (candidate.stops) break;
  }
  if (consumed) {
    if (inTerminal(event.composedPath())) {
      shortcutReleases.set(key, press);
      window.addEventListener("blur", clearReleases, { once: true });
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
  const commands = shortcutCommands(overrides ? [] : usePlugins.getState().items);
  return matchingBindings(
    event,
    commands.filter((command) => ids.includes(command.id)),
    shortcuts,
    mac,
  ).map((match) => ({ ...match, run: () => run(match.command.id) }));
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
  const settings = configuration ?? useSettings.getState().settings;
  const definitions = shortcutCommands(configuration ? [] : usePlugins.getState().items);
  const candidates: ShortcutCandidate[] = [];
  // A terminal provider may mount the host screen in an open shadow root.
  // Collect local shortcuts from the real input, before the event is retargeted.
  const path = event.composedPath();
  const terminal = inTerminal(path);
  const target = terminal ? path[0] : event.target;
  if (target instanceof Element)
    target.dispatchEvent(
      new CustomEvent<Collector>(COLLECTION, { bubbles: true, detail: { event, candidates } }),
    );
  if (includeWorkbench || (!configuration && candidates.length > 0)) {
    const global = workbenchMatches(
      event,
      definitions.filter(
        (command) =>
          command.scope === "workbench" &&
          (!configuration || configuration.workbench?.ids.includes(command.id)),
      ),
      settings,
      { text: !terminal && isTextTarget(event.target), terminal },
      candidates,
      configuration?.mac,
    );
    for (const match of global.matches) {
      candidates.push({
        ...match,
        run: bindWorkbenchAction(match.command.id, configuration),
      });
    }
  }
  const result = executeShortcutCandidates(event, candidates, settings.shortcutRules);
  results.set(event, result);
  return result;
}
