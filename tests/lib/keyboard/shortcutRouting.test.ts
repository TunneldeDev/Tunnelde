import * as keyboardActions from "@/lib/keyboard/actions";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent } from "@testing-library/react";
import {
  bindShortcutProvider,
  consumeShortcutRelease,
  dispatchShortcuts,
  executeShortcutCandidates,
  scopedShortcutCandidates,
  type ShortcutCandidate,
  type ShortcutRules,
} from "@/lib/keyboard/routing";
import { SHORTCUT_COMMANDS } from "@/lib/keyboard/registry";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { useSettings } from "@/store/preferences/settings";
import { usePlugins } from "@/store/plugins";
const event = () =>
  new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true, cancelable: true });
const candidate = (id: string, run = vi.fn(() => true)): ShortcutCandidate => ({
  command: { id, scope: "workbench", defaults: ["Mod+J"], label: id },
  binding: "Mod+J",
  run,
});
beforeEach(() => {
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS } });
  usePlugins.setState({ items: [] });
});
describe("shortcut routing", () => {
  it("yields workbench shortcuts to an embedded remote desktop", () => {
    const surface = document.createElement("div");
    surface.dataset.remoteDesktop = "";
    const input = document.createElement("textarea");
    surface.append(input);
    document.body.append(surface);
    const run = vi.spyOn(keyboardActions, "runWorkbenchCommand").mockReturnValue(true);
    try {
      const key = new KeyboardEvent("keydown", {
        key: "w",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(key);
      expect(dispatchShortcuts(key, true)).toEqual({ handled: false, consumed: false });
      expect(run).not.toHaveBeenCalled();
      expect(key.defaultPrevented).toBe(false);
    } finally {
      surface.remove();
    }
  });

  it("allows the workbench close command from a text input", () => {
    const input = document.createElement("textarea");
    document.body.append(input);
    const run = vi.spyOn(keyboardActions, "runWorkbenchCommand").mockReturnValue(true);
    try {
      const key = new KeyboardEvent("keydown", {
        key: "w",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(key);
      expect(dispatchShortcuts(key, true)).toEqual({ handled: true, consumed: true });
      expect(run).toHaveBeenCalledWith("tab.close");
    } finally {
      input.remove();
      run.mockRestore();
    }
  });
  it("suppresses consumed terminal key releases, including changed modifiers, without stale suppression", () => {
    const element = document.createElement("div");
    element.className = "terminal-host";
    document.body.append(element);
    const unbind = bindShortcutProvider(element, (key) => (key.ctrlKey ? [candidate("copy")] : []));
    const releases: boolean[] = [];
    const release = (event: KeyboardEvent) => releases.push(consumeShortcutRelease(event));
    element.addEventListener("keyup", release);
    try {
      element.dispatchEvent(event());
      element.dispatchEvent(new KeyboardEvent("keyup", { key: "j", bubbles: true }));
      expect(releases).toEqual([true]);
      element.dispatchEvent(new KeyboardEvent("keyup", { key: "j", bubbles: true }));
      expect(releases.at(-1)).toBe(false);
      element.dispatchEvent(event());
      element.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
      element.dispatchEvent(new KeyboardEvent("keyup", { key: "j", bubbles: true }));
      expect(releases.at(-1)).toBe(false);
    } finally {
      unbind();
      element.remove();
    }
  });
  it("keeps a consumed key release out of the terminal focused by a tab switch", () => {
    const first = document.createElement("div");
    const next = document.createElement("div");
    first.className = next.className = "terminal-host";
    const unbind = bindShortcutProvider(first, () => [candidate("tab.next")]);
    const releases: boolean[] = [];
    next.addEventListener("keyup", (key) => releases.push(consumeShortcutRelease(key)));
    try {
      first.dispatchEvent(event());
      fireEvent.keyUp(next, { key: "j" });
      fireEvent.keyUp(next, { key: "j" });
      expect(releases).toEqual([true, false]);
    } finally {
      unbind();
    }
  });
  it("orders all conflicts by descending priority and preserves ties", () => {
    const order: string[] = [];
    const candidates = ["a", "b", "c"].map((id) =>
      candidate(
        id,
        vi.fn(() => {
          order.push(id);
          return true;
        }),
      ),
    );
    executeShortcutCandidates(event(), candidates, {
      b: { "Mod+J": { priority: 10, propagation: "consume" } },
    });
    expect(order).toEqual(["b", "a", "c"]);
  });
  it("keeps conflicting commands by default while suppressing the original key", () => {
    const key = event();
    const a = candidate("a"),
      b = candidate("b");
    expect(executeShortcutCandidates(key, [a, b])).toEqual({ handled: true, consumed: true });
    expect(a.run).toHaveBeenCalledOnce();
    expect(b.run).toHaveBeenCalledOnce();
    expect(key.defaultPrevented).toBe(true);
  });
  it("passes the original key only when every accepted command allows it", () => {
    const key = event();
    const candidates = [candidate("a"), candidate("b")];
    const rules: ShortcutRules = Object.fromEntries(
      candidates.map(({ command }) => [
        command.id,
        { "Mod+J": { priority: 0, propagation: "continue" } },
      ]),
    );
    expect(executeShortcutCandidates(key, candidates, rules).consumed).toBe(false);
    expect(key.defaultPrevented).toBe(false);
    rules.b!["Mod+J"]!.propagation = "consume";
    expect(executeShortcutCandidates(event(), candidates, rules).consumed).toBe(true);
  });
  it("blocks lower priorities only after acceptance; a declined action does not swallow input", () => {
    const high = candidate(
        "high",
        vi.fn(() => false),
      ),
      low = candidate("low");
    const rules: ShortcutRules = { high: { "Mod+J": { priority: 100, propagation: "block" } } };
    executeShortcutCandidates(event(), [low, high], rules);
    expect(low.run).toHaveBeenCalledOnce();
    high.run = vi.fn(() => true);
    vi.mocked(low.run).mockClear();
    executeShortcutCandidates(event(), [low, high], rules);
    expect(low.run).not.toHaveBeenCalled();
    const key = event();
    expect(executeShortcutCandidates(key, [{ ...high, run: () => false }], rules).handled).toBe(
      false,
    );
    expect(key.defaultPrevented).toBe(false);
  });
  it("runs one command once even when Mod and explicit Ctrl bindings overlap", () => {
    const a = candidate("a"),
      b = { ...a, binding: "Ctrl+J" };
    executeShortcutCandidates(event(), [a, b]);
    expect(a.run).toHaveBeenCalledOnce();
  });
  it("does not treat an unrelated disclosure button as an open popup", () => {
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        keyboardShortcuts: { "files.copy": ["Mod+J"] },
        shortcutRules: { "files.copy": { "Mod+J": { priority: 100, propagation: "continue" } } },
      },
    });
    const page = document.createElement("div");
    const disclosure = document.createElement("button");
    disclosure.setAttribute("aria-expanded", "true");
    disclosure.setAttribute("aria-controls", "group-panel");
    const panel = document.createElement("div");
    panel.id = "group-panel";
    const list = document.createElement("div");
    list.tabIndex = 0;
    page.append(disclosure, panel, list);
    document.body.append(page);
    const run = vi.fn(() => true);
    const unbind = bindShortcutProvider(list, (key) =>
      scopedShortcutCandidates(key, ["files.copy"], run),
    );
    try {
      fireEvent.keyDown(list, { key: "j", ctrlKey: true });
      expect(run).toHaveBeenCalledOnce();
      disclosure.remove();
    } finally {
      unbind();
      page.remove();
    }
  });
  it("collects scoped commands, passes through without duplicate fallback, and unsubscribes", () => {
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        keyboardShortcuts: { "files.copy": ["Mod+J"] },
        shortcutRules: { "files.copy": { "Mod+J": { priority: 100, propagation: "continue" } } },
      },
    });
    const element = document.createElement("div");
    document.body.append(element);
    const run = vi.fn(() => true);
    const unbind = bindShortcutProvider(element, (key) =>
      scopedShortcutCandidates(key, ["files.copy"], run),
    );
    const key = event();
    element.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
    dispatchShortcuts(key);
    expect(run).toHaveBeenCalledOnce();
    unbind();
    element.dispatchEvent(event());
    expect(run).toHaveBeenCalledOnce();
    element.remove();
  });
  it("does not route IME, AltGr or dialog input", () => {
    const element = document.createElement("div");
    element.setAttribute("role", "dialog");
    document.body.append(element);
    const run = vi.fn(() => true);
    const unbind = bindShortcutProvider(element, () => [candidate("a", run)]);
    element.dispatchEvent(event());
    element.removeAttribute("role");
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "j", ctrlKey: true, isComposing: true }),
    );
    const altgr = event();
    vi.spyOn(altgr, "getModifierState").mockReturnValue(true);
    element.dispatchEvent(altgr);
    expect(run).not.toHaveBeenCalled();
    unbind();
    element.remove();
  });
  it("allows higher-priority aliases to determine the rule and deduplicates a command", () => {
    const command = SHORTCUT_COMMANDS.find((item) => item.id === "files.copy")!;
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, keyboardShortcuts: { [command.id]: ["Mod+J", "Ctrl+J"] } },
    });
    const run = vi.fn(() => true);
    const key = event();
    executeShortcutCandidates(key, scopedShortcutCandidates(key, [command.id], run), {
      [command.id]: { "Ctrl+J": { priority: 900, propagation: "continue" } },
    });
    expect(key.defaultPrevented).toBe(false);
    expect(run).toHaveBeenCalledOnce();
  });
});

it.each([true, false])("routes shortcuts with a non-modal panel inside=%s", (inside) => {
  const floating = document.createElement("section");
  floating.setAttribute("role", "dialog");
  floating.setAttribute("aria-modal", "false");
  const element = document.createElement("div");
  document.body.append(floating);
  if (inside) floating.append(element);
  else document.body.append(element);
  const run = vi.fn(() => true);
  const unbind = bindShortcutProvider(element, () => [candidate("copy", run)]);
  try {
    const key = event();
    element.dispatchEvent(key);
    expect(run).toHaveBeenCalledOnce();
    expect(key.defaultPrevented).toBe(true);
  } finally {
    unbind();
    element.remove();
    floating.remove();
  }
});
