import { beforeEach, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { bindTerminalKeys } from "@/features/terminal/runtime/terminalKeyBindings";
import type { TerminalViewServices } from "@/features/terminal/runtime/terminalViewServices";
import { previewShortcut } from "@/features/settings/data/shortcutPreview";
import * as actions from "@/lib/keyboard/actions";
import { dispatchShortcuts } from "@/lib/keyboard/routing";
import * as registry from "@/lib/keyboard/registry";
import { useSettings } from "@/store/preferences/settings";
import { usePlugins } from "@/store/plugins";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

beforeEach(() => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS } });
  usePlugins.setState({ items: [] });
});

// Exercise the production window capture and terminal provider with a synthetic
// terminal. Only the reference keydown below may reach an action or the terminal.
function compare(key: string, selected: boolean, detached = false) {
  const { settings } = useSettings.getState();
  const element = document.createElement("div");
  const input = document.createElement("textarea");
  element.className = "terminal-host";
  element.append(input);
  document.body.append(element);
  const called: string[] = [];
  const run = vi.spyOn(actions, "runWorkbenchCommand").mockImplementation((id) => {
    called.push(id);
    return true;
  });
  const send = vi.fn();
  const collect = vi.fn();
  const capture = (event: KeyboardEvent) => dispatchShortcuts(event);
  if (!detached) window.addEventListener("keydown", capture, true);
  document.addEventListener("tunnelde:collect-shortcuts", collect);
  const stop = bindTerminalKeys({
    element,
    instance: {
      hasSelection: () => selected,
      modes: { mouseTrackingMode: "none" },
      attachCustomKeyEventHandler: vi.fn(),
      input: send,
    } as unknown as Terminal,
    serviceRef: {
      current: {
        settings: { read: () => settings },
        dialogOpen: () => false,
        isolatedShortcuts: detached,
      } as unknown as TerminalViewServices,
    },
    checkpointingRef: { current: false },
    copy: () => called.push("terminal.copy"),
    paste: () => called.push("terminal.paste"),
    acceptSuggestion: () => false,
    isDisposed: () => false,
    isEnded: () => false,
  });
  try {
    const result = previewShortcut({
      binding: `Ctrl+${key.toUpperCase()}`,
      target: selected ? "selection" : "terminal",
      detached,
      definitions: registry.shortcutCommands(usePlugins.getState().items),
      overrides: settings.keyboardShortcuts,
      rules: settings.shortcutRules,
    });
    expect(called).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();

    const event = new KeyboardEvent("keydown", {
      key,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(event);
    expect(collect).toHaveBeenCalledTimes(detached ? 0 : 1);
    expect(called).toEqual(
      result.steps.filter((step) => step.status === "accepted").map((step) => step.command.id),
    );
    expect(result.outcome).toBe(event.defaultPrevented ? "terminalConsumed" : "terminalPass");
    return called;
  } finally {
    stop();
    run.mockRestore();
    document.removeEventListener("tunnelde:collect-shortcuts", collect);
    window.removeEventListener("keydown", capture, true);
    element.remove();
  }
}

it("agrees with the terminal provider and workbench on default and unbound shortcuts", () => {
  for (const key of ["c", "v", "b", "w", "j"]) compare(key, false);
  expect(compare("c", true)).toEqual(["terminal.copy"]);
  useSettings.setState({
    settings: { ...DEFAULT_SETTINGS, keyboardShortcuts: { "tab.close": [] } },
  });
  expect(compare("w", false)).toEqual([]);
});

it("shows detached Windows terminal tab actions instead of reporting passthrough", () => {
  const { settings } = useSettings.getState();
  const result = previewShortcut({
    binding: "Ctrl+W",
    target: "terminal",
    detached: true,
    definitions: registry.shortcutCommands([]),
    overrides: settings.keyboardShortcuts,
    rules: settings.shortcutRules,
  });
  expect(
    result.steps.filter((step) => step.status === "accepted").map((step) => step.command.id),
  ).toEqual(["tab.close"]);
});

it("tracks changes to the shared terminal policy without a separate platform table", () => {
  const policy = registry.terminalAllowsCommand;
  const permission = vi.spyOn(registry, "terminalAllowsCommand");
  for (const allowed of [false, true]) {
    permission.mockImplementation((event, id, overrides) =>
      id === "tab.close" ? allowed : policy(event, id, overrides),
    );
    expect(compare("w", false)).toEqual(allowed ? ["tab.close"] : []);
  }
});

it("agrees on a declined block, an accepted block and a higher priority workbench alias", () => {
  useSettings.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      keyboardShortcuts: {
        "page.settings": ["Ctrl+C", "Mod+C"],
        "terminal.paste": ["Ctrl+C"],
      },
      shortcutRules: {
        "page.settings": {
          "Ctrl+C": { priority: 400, propagation: "continue" },
          "Mod+C": { priority: 0, propagation: "block" },
        },
        "terminal.copy": { "Mod+C": { priority: 200, propagation: "block" } },
        "terminal.paste": { "Ctrl+C": { priority: 100, propagation: "continue" } },
      },
    },
  });
  expect(compare("c", false)).toEqual(["page.settings", "terminal.paste"]);
  expect(compare("c", true)).toEqual(["page.settings", "terminal.copy"]);
  expect(compare("c", false, true)).toEqual(["terminal.paste"]);
  expect(compare("c", true, true)).toEqual(["terminal.copy"]);
});
