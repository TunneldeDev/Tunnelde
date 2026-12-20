import { describe, expect, it } from "vitest";
import {
  bindingsFor,
  matchesCommand,
  normalizeShortcut,
  recordShortcut,
  shortcutMatches,
  shortcutConflict,
  shortcutCommands,
  shortcutFilter,
  terminalAllowsCommand,
} from "@/lib/keyboard/registry";

const key = (options: KeyboardEventInit) => new KeyboardEvent("keydown", options);

describe("application keyboard registry", () => {
  it("uses Finder-style file shortcuts on macOS while preserving overrides and other platforms", () => {
    expect(bindingsFor("files.delete", {}, true)).toEqual(["Meta+Backspace"]);
    expect(bindingsFor("files.delete", {}, false)).toEqual(["Delete"]);
    expect(bindingsFor("files.forceDelete", {}, true)).toEqual(["Meta+Shift+Backspace"]);
    expect(bindingsFor("files.forceDelete", {}, false)).toEqual(["Shift+Delete"]);
    expect(
      shortcutMatches(
        key({ key: "Backspace", metaKey: true, shiftKey: true }),
        "Meta+Shift+Backspace",
      ),
    ).toBe(true);
    expect(shortcutMatches(key({ key: "Backspace", metaKey: true }), "Meta+Shift+Backspace")).toBe(
      false,
    );
    expect(bindingsFor("files.delete", { "files.delete": ["F8"] }, true)).toEqual(["F8"]);
    expect(shortcutMatches(key({ key: "Backspace", metaKey: true }), "Meta+Backspace")).toBe(true);
    expect(shortcutMatches(key({ key: "Backspace" }), "Meta+Backspace")).toBe(false);
    expect(shortcutMatches(key({ key: "Backspace", ctrlKey: true }), "Meta+Backspace")).toBe(false);
    expect(bindingsFor("files.rename", {}, true)).toContain("Enter");
    expect(bindingsFor("files.open", {}, true)).not.toContain("Enter");
    expect(bindingsFor("files.open", {}, true)).toContain("Meta+ArrowDown");
    expect(bindingsFor("files.hidden", {}, true)).toEqual(["Meta+Shift+Period"]);
    expect(bindingsFor("files.parent", {}, true)).not.toContain("Backspace");
  });
  it("keeps force delete on Shift plus a remapped delete chord unless explicitly configured", () => {
    const remapped = { "files.delete": ["F8", "Ctrl+D"] };
    expect(bindingsFor("files.forceDelete", remapped, false)).toEqual(["Shift+F8", "Ctrl+Shift+D"]);
    expect(bindingsFor("files.forceDelete", { ...remapped, "files.forceDelete": ["F9"] })).toEqual([
      "F9",
    ]);
    expect(bindingsFor("files.forceDelete", { "files.delete": [] })).toEqual([]);
    expect(bindingsFor("files.forceDelete", { "files.delete": ["Shift+F8"] })).toEqual([]);
  });
  it("does not register formatting when no plugin contributes it", () => {
    expect(shortcutCommands().some((item) => item.id === "editor.format")).toBe(false);
  });
  it("filters both sides of plugin conflicts without listing unrelated commands", () => {
    const definitions = shortcutCommands([
      {
        id: "formatter",
        name: "Formatter",
        runtime: "node",
        views: [],
        commands: [
          {
            id: "pretty",
            title: "Format",
            keybindings: ["Mod+Shift+F"],
            editor: { extensions: ["json"], format: true },
          },
        ],
      },
    ] as never);
    const plugin = definitions.find((item) => item.plugin?.id === "formatter")!;
    const builtin = definitions.find((item) => item.id === "palette.content")!;
    expect(
      shortcutFilter(plugin, "@is:conflict & @plugins:formatter", {}, definitions, plugin.id),
    ).toBe(true);
    expect(
      shortcutFilter(builtin, "@is:conflict & @plugins:formatter", {}, definitions, builtin.id),
    ).toBe(true);
    expect(
      shortcutFilter(builtin, "@is:conflict & @plugins:other", {}, definitions, builtin.id),
    ).toBe(false);
  });
  it("matches and records Option letter shortcuts when macOS produces special characters", () => {
    for (const value of ["ƒ", "ˇ", "Dead"]) {
      const event = key({ key: value, code: "KeyF", altKey: true, shiftKey: true });
      expect(shortcutMatches(event, "Alt+Shift+F")).toBe(true);
      expect(recordShortcut(event)).toBe("Alt+Shift+F");
      expect(shortcutMatches(event, "Alt+F")).toBe(false);
      expect(shortcutMatches(event, "Mod+Shift+F")).toBe(false);
    }
    expect(shortcutMatches(key({ key: "F", altKey: true, shiftKey: true }), "Alt+Shift+F")).toBe(
      true,
    );
    expect(shortcutMatches(key({ key: "ф", code: "KeyF" }), "F")).toBe(false);
    expect(
      shortcutMatches(
        key({ key: "ˇ", code: "KeyF", altKey: true, shiftKey: true, isComposing: true }),
        "Alt+Shift+F",
      ),
    ).toBe(false);
  });
  it("matches settings on the physical comma key with a Chinese punctuation value", () => {
    for (const primary of [{ ctrlKey: true }, { metaKey: true }]) {
      expect(matchesCommand(key({ key: "，", code: "Comma", ...primary }), "page.settings")).toBe(
        true,
      );
      expect(matchesCommand(key({ key: ",", ...primary }), "page.settings")).toBe(true);
    }
    expect(
      matchesCommand(
        key({ key: "Process", code: "Comma", ctrlKey: true, isComposing: true }),
        "page.settings",
      ),
    ).toBe(true);
    expect(
      matchesCommand(
        {
          key: "Unidentified",
          code: "",
          ctrlKey: true,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          isComposing: true,
          keyCode: 188,
        },
        "page.settings",
      ),
    ).toBe(true);
  });
  it("replaces defaults, supports explicit disable, and restores defaults by removing an override", () => {
    const custom = { "page.settings": ["Mod+Shift+Y"] };
    expect(matchesCommand(key({ key: ",", ctrlKey: true }), "page.settings", custom)).toBe(false);
    expect(
      matchesCommand(key({ key: "Y", ctrlKey: true, shiftKey: true }), "page.settings", custom),
    ).toBe(true);
    expect(bindingsFor("page.settings", { "page.settings": [] })).toEqual([]);
    expect(bindingsFor("page.settings", {})).toEqual(["Mod+Comma"]);
  });
  it("records canonical bindings and rejects composition, AltGr and modifier-only input", () => {
    expect(recordShortcut(key({ key: "，", code: "Comma", ctrlKey: true }))).toBe("Mod+Comma");
    expect(recordShortcut(key({ key: "Control", ctrlKey: true }))).toBeNull();
    const altGr = key({ key: "k", ctrlKey: true, altKey: true });
    Object.defineProperty(altGr, "getModifierState", {
      value: (name: string) => name === "AltGraph",
    });
    expect(recordShortcut(altGr)).toBeNull();
    expect(matchesCommand(altGr, "editor.save", { "editor.save": ["Mod+Alt+K"] })).toBe(false);
    const chord = key({ key: "k", ctrlKey: true, altKey: true });
    expect(recordShortcut(chord)).toBe("Mod+Alt+K");
    expect(matchesCommand(chord, "editor.save", { "editor.save": ["Mod+Alt+K"] })).toBe(true);
    expect(
      matchesCommand(key({ key: ",", ctrlKey: true, isComposing: true }), "page.settings"),
    ).toBe(false);
    expect(normalizeShortcut("Mod+Ctrl+K")).toBeNull();
  });
  it("rejects conflicts in a shared context while allowing file and workbench context precedence", () => {
    expect(shortcutConflict("page.settings", "Ctrl+K", {})?.id).toBe("palette.open");
    expect(shortcutConflict("files.rename", "Mod+C", {})?.id).toBe("files.copy");
    expect(shortcutConflict("files.newFile", "Mod+N", {})).toBeUndefined();
    expect(matchesCommand(key({ key: "n", ctrlKey: true }), "files.newFile")).toBe(true);
    expect(matchesCommand(key({ key: "n", ctrlKey: true }), "host.new")).toBe(true);
  });
  it("preserves shell control chords while permitting settings and deliberate terminal-safe commands", () => {
    expect(terminalAllowsCommand(key({ key: "k", ctrlKey: true }), "palette.open", {})).toBe(false);
    expect(terminalAllowsCommand(key({ key: ",", ctrlKey: true }), "page.settings", {})).toBe(true);
    expect(
      terminalAllowsCommand(key({ key: "|", ctrlKey: true, shiftKey: true }), "tab.splitDown", {}),
    ).toBe(false);
    expect(
      terminalAllowsCommand(key({ key: "Y", ctrlKey: true, shiftKey: true }), "sidebar.toggle", {
        "sidebar.toggle": ["Mod+Shift+Y"],
      }),
    ).toBe(true);
  });
});
