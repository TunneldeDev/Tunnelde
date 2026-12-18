import { expect, it } from "vitest";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import {
  parseSettingsJson,
  settingsJsonSnapshot,
  SETTINGS_JSON_PATHS,
} from "@/lib/prefs/jsonDocument";

it("round-trips every editable preference under an explicit namespace", () => {
  const defaults = createDefaultSettings();
  const editable = Object.fromEntries(
    Object.entries(defaults).filter(
      ([key]) => !["skippedVersion", "lastUpdateCheck"].includes(key),
    ),
  );
  expect(Object.keys(SETTINGS_JSON_PATHS).sort()).toEqual(Object.keys(editable).sort());
  const paths = Object.values(SETTINGS_JSON_PATHS).map((path) => path.join("."));
  expect(new Set(paths).size).toBe(paths.length);
  const document = settingsJsonSnapshot(defaults);
  expect(Object.keys(document)).toEqual([
    "general",
    "appearance",
    "workspace",
    "terminal",
    "files",
    "transfers",
    "editor",
    "monitoring",
    "shortcuts",
    "network",
    "updates",
    "plugins",
  ]);
  expect(document.plugins).toEqual({ uiProviders: {}, mountHostDetailsSelection: null });
  expect(document.editor).toEqual({
    wordWrap: defaults.editorWordWrap,
    tabSize: defaults.editorTabSize,
    spellCheck: defaults.editorSpellCheck,
    draftRecovery: defaults.editorDraftRecovery,
  });
  expect(parseSettingsJson(JSON.stringify(document))).toEqual(editable);
  expect(document).not.toHaveProperty("uiProviders");
  expect(document).not.toHaveProperty("mountHostDetailsSelection");
  expect(document).not.toHaveProperty("skippedVersion");
  expect(document).not.toHaveProperty("lastUpdateCheck");
});

it("preserves literal map IDs and empty values", () => {
  const values = {
    colors: { "terminal.background": "#112233" },
    keyboardShortcuts: { "demo.plugin.run": ["Ctrl+P", "Alt+F1"] },
    shortcutRules: { "demo.plugin.run": { "Ctrl+P": { priority: 3, propagation: "continue" } } },
    uiProviders: {
      "preferences.editor": { pluginId: "demo.plugin", viewId: "editor.preferences" },
    },
    mountHostDetailsSelection: null,
    userCss: "",
    hostDirectConnect: false,
    transferConcurrency: 0,
    network: {
      profiles: [],
      defaultProxy: "",
      features: { "plugin:demo.plugin": { kind: "direct" } },
    },
  };
  const document = settingsJsonSnapshot(values);
  expect(document.plugins).toEqual({
    uiProviders: values.uiProviders,
    mountHostDetailsSelection: null,
  });
  expect(document.shortcuts).toEqual({
    bindings: values.keyboardShortcuts,
    rules: values.shortcutRules,
  });
  expect(parseSettingsJson(JSON.stringify(document))).toEqual(values);
  expect(
    parseSettingsJson('{"plugins":{"uiProviders":{}},"shortcuts":{"bindings":{},"rules":{}}}'),
  ).toEqual({ uiProviders: {}, keyboardShortcuts: {}, shortcutRules: {} });
  expect(settingsJsonSnapshot(parseSettingsJson('{"appearance":{},"plugins":{}}'))).toEqual({});
});

it("rejects unknown groups and fields and duplicate aliases", () => {
  for (const value of [
    { unsupported: true },
    { plugins: { prettier: { printWidth: 100 } } },
    { appearance: { spellingMistake: true } },
    { editor: { theme: "dark" } },
    { editor: { skippedVersion: "1" } },
    { lastUpdateCheck: 12 },
    JSON.parse('{"plugins":{"__proto__":{}}}'),
    JSON.parse('{"__proto__":{"theme":"light"}}'),
  ])
    expect(() => parseSettingsJson(JSON.stringify(value))).toThrow("settings.jsonUnknownKey");
  for (const value of [
    { theme: "light", appearance: { theme: "dark" } },
    { plugins: { uiProviders: {} }, uiProviders: {} },
    { appearance: { monoFontSize: 14 }, monoFontSize: 14 },
  ])
    expect(() => parseSettingsJson(JSON.stringify(value))).toThrow("settings.jsonDuplicateKey");
  for (const value of [null, [], true, { appearance: [] }, { plugins: null }, { editor: false }])
    expect(() => parseSettingsJson(JSON.stringify(value))).toThrow("settings.jsonObjectRequired");
  expect(() => parseSettingsJson("{")).toThrow("settings.jsonInvalid");
});

it("decodes old partial drafts and distinct legacy aliases without expanding object leaves", () => {
  expect(
    parseSettingsJson('{"monoFontSize":21,"uiProviders":{},"network":{"profiles":[]}}'),
  ).toEqual({ monoFontSize: 21, uiProviders: {}, network: { profiles: [] } });
  const values = parseSettingsJson('{"appearance":{"theme":"light"},"monoFontSize":21}');
  expect(settingsJsonSnapshot(values)).toEqual({
    appearance: { theme: "light", monoFontSize: 21 },
  });
  expect(parseSettingsJson('{"editor":{"tabSize":"invalid"}}')).toEqual({
    editorTabSize: "invalid",
  });
});
