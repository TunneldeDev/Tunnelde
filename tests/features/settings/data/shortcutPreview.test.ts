import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  previewBinding,
  previewShortcut,
  type PreviewTarget,
} from "@/features/settings/data/shortcutPreview";
import {
  displayShortcut,
  SHORTCUT_COMMANDS,
  terminalAllowsCommand,
  type ShortcutCommand,
  type ShortcutOverrides,
} from "@/lib/keyboard/registry";
import type { ShortcutRules } from "@/lib/keyboard/rules";

function inspect(
  binding: string,
  target: PreviewTarget,
  overrides: ShortcutOverrides = {},
  rules: ShortcutRules = {},
  definitions: ShortcutCommand[] = SHORTCUT_COMMANDS,
  detached = false,
) {
  return previewShortcut({ binding, target, detached, definitions, overrides, rules });
}
const ids = (result: ReturnType<typeof inspect>) => result.steps.map((step) => step.command.id);
const plugin: ShortcutCommand = {
  id: "plugin.c.4.demo.run",
  plugin: { id: "demo", command: "run" },
  title: "Demo: Run",
  label: "pluginView.run",
  scope: "workbench",
  input: true,
  defaults: ["Mod+C"],
};

beforeEach(() => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
});

describe("shortcut preview", () => {
  it.each([
    "Ctrl+Comma",
    "Meta+Alt+Minus",
    "Ctrl+Shift+Equal",
    "Meta+Plus",
    "Ctrl+Backslash",
    "Ctrl+Tab",
    "F1",
  ])("recovers recorded display values for %s", (binding) => {
    for (const mac of [true, false])
      expect(previewBinding(displayShortcut(binding, mac))).toBe(binding);
  });

  it("accepts typed chords and leaves incomplete or invalid searches alone", () => {
    expect(previewBinding(" ctrl + shift + n ")).toBe("Ctrl+Shift+N");
    expect(previewBinding("cmd+alt+q")).toBe("Meta+Alt+Q");
    for (const value of ["", "Ctrl+", "Ctrl+Meta+B", "Mod+Mod+C", "terminal.copy", "constructor"])
      expect(previewBinding(value)).toBeNull();
  });

  it("keeps the current platform terminal policy for workbench bindings", () => {
    for (const [binding, id] of [
      ["Ctrl+W", "tab.close"],
      ["Ctrl+2", "tab.focus2"],
      ["Ctrl+B", "sidebar.toggle"],
      ["Ctrl+Comma", "page.settings"],
      ["Ctrl+Shift+P", "palette.open"],
    ] as const) {
      const key = new KeyboardEvent("keydown", {
        ctrlKey: true,
        shiftKey: binding.includes("Shift"),
        key: binding.split("+").at(-1),
      });
      const allowed = terminalAllowsCommand(key, id, {});
      const terminal = inspect(binding, "terminal");
      expect(ids(terminal)).toEqual(allowed ? [id] : []);
      expect(terminal.reserved).toBe(!allowed);
      expect(ids(inspect(binding, "workbench"))).toEqual([id]);
      expect(inspect(binding, "terminal", { [id]: [] }).outcome).toBe("terminalPass");
    }
    expect(
      inspect(
        "Ctrl+B",
        "terminal",
        {},
        {
          "sidebar.toggle": { "Mod+B": { priority: 0, propagation: "consume" } },
        },
      ).outcome,
    ).toBe("terminalConsumed");
  });

  it("distinguishes selection, copy overrides, mouse reporting and enhanced keyboard mode", () => {
    expect(inspect("Ctrl+C", "terminal")).toMatchObject({
      outcome: "terminalPass",
      steps: [{ status: "noSelection" }],
    });
    expect(inspect("Ctrl+C", "selection").outcome).toBe("terminalConsumed");
    expect(inspect("Ctrl+C", "selection", { "terminal.copy": [] }).steps).toEqual([]);
    expect(inspect("Ctrl+Shift+C", "terminal")).toMatchObject({
      outcome: "terminalMaybe",
      steps: [{ status: "mouseMode" }],
    });
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    expect(ids(inspect("Ctrl+C", "selection"))).toEqual([]);
    expect(ids(inspect("Mod+C", "selection"))).toEqual(["terminal.copy"]);
    expect(inspect("Alt+ArrowLeft", "terminal")).toMatchObject({
      outcome: "terminalMaybe",
      steps: [{ status: "keyboardMode" }],
    });
    expect(
      inspect("Alt+ArrowLeft", "terminal", { "terminal.wordLeft": ["Alt+ArrowLeft"] }).outcome,
    ).toBe("terminalConsumed");
  });

  it("orders plugin conflicts, deduplicates aliases, skips only after an accepted block", () => {
    const definitions = [...SHORTCUT_COMMANDS, plugin];
    const shortcuts = { "terminal.copy": ["Mod+C", "Ctrl+C"] };
    const rules: ShortcutRules = {
      "terminal.copy": {
        "Mod+C": { priority: -1, propagation: "continue" },
        "Ctrl+C": { priority: 200, propagation: "block" },
      },
      [plugin.id]: { "Mod+C": { priority: 100, propagation: "continue" } },
    };
    const selected = inspect("Ctrl+C", "selection", shortcuts, rules, definitions);
    expect(ids(selected)).toEqual(["terminal.copy", plugin.id]);
    expect(selected).toMatchObject({
      outcome: "terminalConsumed",
      steps: [{ binding: "Ctrl+C", status: "accepted" }, { status: "blocked" }],
    });
    expect(inspect("Ctrl+C", "terminal", shortcuts, rules, definitions)).toMatchObject({
      outcome: "terminalPass",
      steps: [{ status: "noSelection" }, { status: "accepted", conditional: false }],
    });
    expect(ids(inspect("Ctrl+C", "selection", shortcuts, rules, definitions, true))).toEqual([
      "terminal.copy",
    ]);
  });

  it("distinguishes a possible block from a guaranteed consumer later in the order", () => {
    const overrides = { "terminal.paste": ["Ctrl+Shift+C"] };
    const rules: ShortcutRules = {
      "terminal.copy": { "Mod+Shift+C": { priority: 200, propagation: "block" } },
      "terminal.paste": { "Ctrl+Shift+C": { priority: 100, propagation: "continue" } },
    };
    expect(inspect("Ctrl+Shift+C", "terminal", overrides, rules)).toMatchObject({
      outcome: "terminalMaybe",
      steps: [{ status: "mouseMode" }, { conditional: true }],
    });
    delete rules["terminal.paste"];
    expect(inspect("Ctrl+Shift+C", "terminal", overrides, rules).outcome).toBe("terminalConsumed");
  });

  it("respects file list readiness, local defaults, explicit sharing and window isolation", () => {
    expect(ids(inspect("Ctrl+C", "emptyFiles"))).toEqual([]);
    expect(ids(inspect("Ctrl+C", "files"))).toEqual(["files.copy"]);
    expect(ids(inspect("Ctrl+N", "files"))).toEqual(["files.newFile"]);
    expect(inspect("Ctrl+B", "files")).toMatchObject({ reserved: true, steps: [] });
    const overrides = { "page.settings": ["Mod+N"] };
    expect(inspect("Ctrl+N", "files", overrides).localOnly).toBe(true);
    const rules: ShortcutRules = {
      "page.settings": { "Mod+N": { priority: 300, propagation: "continue" } },
    };
    expect(ids(inspect("Ctrl+N", "files", overrides, rules))).toEqual([
      "page.settings",
      "files.newFile",
    ]);
    expect(ids(inspect("Ctrl+N", "files", overrides, rules, SHORTCUT_COMMANDS, true))).toEqual([
      "files.newFile",
    ]);
  });

  it("shows text restrictions, editor-specific acceptance and remote desktop ownership", () => {
    expect(inspect("Ctrl+B", "text")).toMatchObject({ steps: [], reserved: true, outcome: "pass" });
    expect(ids(inspect("Ctrl+W", "editor"))).toEqual(["tab.close"]);
    expect(ids(inspect("Ctrl+S", "editor"))).toEqual(["editor.save"]);
    expect(inspect("Ctrl+Z", "editor")).toMatchObject({
      outcome: "maybe",
      steps: [{ status: "history" }],
    });
    expect(
      inspect("Ctrl+C", "editor", {}, {}, [...SHORTCUT_COMMANDS, { ...plugin, scope: "editor" }]),
    ).toMatchObject({
      outcome: "maybe",
      steps: [{ status: "fileType" }],
    });
    expect(inspect("Ctrl+W", "remote")).toMatchObject({ outcome: "remoteInput", steps: [] });
  });
});
