import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api/ipc";
import type * as Ipc from "@/lib/api/ipc";
import type { Settings } from "@/lib/api/types";
import { parseSettingsJson, settingsJsonSnapshot } from "@/lib/prefs/jsonDocument";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import { useEditors, editorDocument, undoEditorEdit } from "@/store/editors";
import { SETTINGS_EDITOR_ID as id, SETTINGS_EDITOR_PATH } from "@/store/editors/settingsDocument";
import { useSettings } from "@/store/preferences/settings";
import { useWorkspace, workspaceRecords } from "@/store/workspace";
import { useDialogs } from "@/store/ui/dialogs";
import { closeTab } from "@/lib/session/workspace/tabActions";
import { flushEditorDrafts, startDraftRecovery } from "@/lib/editor/recovery/persistence";
import { deferred } from "../editors/editors.testSupport";

vi.mock("@/lib/api/ipc", async (original) => ({
  ...(await original<typeof Ipc>()),
  isTauri: () => true,
}));
let saved: Settings;
const state = () => useEditors.getState();
const entry = () => state().entries[id]!;
const edit = (patch: Record<string, unknown>) =>
  state().change(
    id,
    JSON.stringify(
      settingsJsonSnapshot({ ...parseSettingsJson(entry().content), ...patch }),
      null,
      2,
    ),
  );
let stop: (() => void) | undefined;
beforeEach(() => {
  saved = createDefaultSettings();
  for (const key of Object.keys(state().entries)) state().discard(key);
  useSettings.setState({ settings: saved, saving: false, error: null });
  useDialogs.getState().close();
  useWorkspace.setState({
    tabs: [],
    panes: [{ id: "pane-1", tabIds: [], activeId: null }],
    activeId: null,
    activePaneId: "pane-1",
    layout: { kind: "pane", paneId: "pane-1" },
    split: null,
  });
  vi.spyOn(api, "setLocale").mockResolvedValue(undefined);
  vi.spyOn(api, "localReadText").mockRejectedValue(new Error("unexpected local read"));
  vi.spyOn(api, "localWriteText").mockRejectedValue(new Error("unexpected local write"));
  vi.spyOn(api, "updateSettings").mockImplementation(async (patch, expected) => {
    for (const [key, value] of Object.entries(expected ?? {})) {
      if (JSON.stringify(saved[key as keyof Settings]) !== JSON.stringify(value))
        throw { code: "validation", message: "settings.jsonChanged" };
    }
    if (patch.monoFontSize !== undefined && typeof patch.monoFontSize !== "number")
      throw { code: "validation", message: "settings.invalid" };
    saved = { ...saved, ...patch };
    return saved;
  });
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
});

it("opens one virtual settings document and focuses duplicates while retaining edits and history", () => {
  useWorkspace.getState().openSettingsEditor();
  const original = entry().content;
  edit({ theme: "light" });
  const documentId = entry().documentId;
  useWorkspace.getState().openPage("welcome");
  useWorkspace.getState().openSettingsEditor();
  expect(useWorkspace.getState().tabs.filter((tab) => tab.id === id)).toHaveLength(1);
  expect(useWorkspace.getState().activeId).toBe(id);
  expect(entry()).toMatchObject({
    origin: { kind: "settings" },
    path: SETTINGS_EDITOR_PATH,
    documentId,
  });
  expect(JSON.parse(entry().content).appearance.theme).toBe("light");
  expect(undoEditorEdit(id)).toBe(true);
  expect(entry().content).toBe(original);
  expect(api.localReadText).not.toHaveBeenCalled();
});

it("saves a baseline diff through the settings owner and preserves unrelated current preferences", async () => {
  useWorkspace.getState().openSettingsEditor();
  const theme = JSON.parse(entry().baseline).appearance.theme;
  saved = { ...saved, monoFontSize: 23 };
  useSettings.getState().applyRemote(saved);
  edit({ theme: "light" });
  expect(await state().save(id)).toBe(true);
  expect(api.updateSettings).toHaveBeenCalledWith({ theme: "light" }, { theme });
  expect(saved.monoFontSize).toBe(23);
  expect(state().isDirty(id)).toBe(false);
  expect(api.localWriteText).not.toHaveBeenCalled();
});

it("saves native monitoring choices and reflects the window shortened by a retention change", async () => {
  useWorkspace.getState().openSettingsEditor();
  expect(JSON.parse(entry().content).monitoring).toEqual({
    intervalMs: 3000,
    background: true,
    mode: "panel",
    backgroundIntervalMs: 0,
    windowMinutes: 15,
    historyMinutes: 1440,
  });
  const choices = {
    monitorBackground: false,
    monitorMode: "connection",
    monitorBackgroundIntervalMs: 5000,
    monitorWindowMinutes: 720,
  };
  edit(choices);
  expect(await state().save(id)).toBe(true);
  expect(api.updateSettings).toHaveBeenCalledWith(choices, {
    monitorBackground: true,
    monitorMode: "panel",
    monitorBackgroundIntervalMs: 0,
    monitorWindowMinutes: 15,
  });
  vi.mocked(api.updateSettings).mockResolvedValueOnce({
    ...saved,
    monitorHistoryMinutes: 60,
    monitorWindowMinutes: 60,
  });
  edit({ monitorHistoryMinutes: 60 });
  expect(await state().save(id)).toBe(true);
  expect(api.updateSettings).toHaveBeenLastCalledWith(
    { monitorHistoryMinutes: 60 },
    { monitorHistoryMinutes: 1440 },
  );
  expect(JSON.parse(entry().content).monitoring).toMatchObject({
    windowMinutes: 60,
    historyMinutes: 60,
  });
  expect(state().isDirty(id)).toBe(false);
});

it("includes navigation depth in JSON snapshots and checks its original value on save", async () => {
  useWorkspace.getState().openSettingsEditor();
  expect(JSON.parse(entry().content).general.navigationDepth).toBe("2");
  edit({ settingsNavigationDepth: "full" });
  saved = { ...saved, theme: "light" };
  useSettings.getState().applyRemote(saved);
  expect(await state().save(id)).toBe(true);
  expect(api.updateSettings).toHaveBeenLastCalledWith(
    { settingsNavigationDepth: "full" },
    { settingsNavigationDepth: "2" },
  );
  expect(saved.settingsNavigationDepth).toBe("full");
  expect(saved.theme).toBe("light");
  edit({ settingsNavigationDepth: "1" });
  saved = { ...saved, settingsNavigationDepth: "3" };
  useSettings.getState().applyRemote(saved);
  expect(await state().save(id)).toBe(false);
  expect(entry().saveConflict).toBe(true);
  expect(JSON.parse(entry().content).general.navigationDepth).toBe("1");
  expect(saved.settingsNavigationDepth).toBe("3");
});

it.each([
  ["{", "jsonInvalid"],
  ["[]", "jsonObjectRequired"],
  ["null", "jsonObjectRequired"],
  ['{"unknownSetting":true}', "jsonUnknownKey"],
  ['{"lastUpdateCheck":12}', "jsonUnknownKey"],
])("retains invalid JSON draft %s without invoking a settings or file writer", async (text) => {
  useWorkspace.getState().openSettingsEditor();
  state().change(id, text);
  expect(await state().save(id)).toBe(false);
  expect(entry().content).toBe(text);
  expect(entry().saveFailure).toBeTruthy();
  expect(state().isDirty(id)).toBe(true);
  expect(api.updateSettings).not.toHaveBeenCalled();
  expect(api.localWriteText).not.toHaveBeenCalled();
});

it("keeps rejected owner validation drafts and permits correction and retry", async () => {
  useWorkspace.getState().openSettingsEditor();
  const baseline = entry().baseline;
  edit({ monoFontSize: "invalid" });
  expect(await state().save(id)).toBe(false);
  expect(entry().baseline).toBe(baseline);
  expect(JSON.parse(entry().content).appearance.monoFontSize).toBe("invalid");
  edit({ monoFontSize: 21 });
  expect(await state().save(id)).toBe(true);
  expect(saved.monoFontSize).toBe(21);
  expect(entry().saveFailure).toBeUndefined();
});

it("coalesces saves and keeps typing during a pending save dirty against its submitted baseline", async () => {
  useWorkspace.getState().openSettingsEditor();
  const response = deferred<Settings>();
  vi.mocked(api.updateSettings).mockReturnValueOnce(response.promise);
  edit({ monoFontSize: 21 });
  const operation = state().save(id);
  expect(state().save(id)).toBe(operation);
  await vi.waitFor(() => expect(api.updateSettings).toHaveBeenCalledOnce());
  edit({ monoFontSize: 22 });
  response.resolve({ ...saved, monoFontSize: 21 });
  expect(await operation).toBe(true);
  expect(JSON.parse(entry().baseline).appearance.monoFontSize).toBe(21);
  expect(JSON.parse(entry().content).appearance.monoFontSize).toBe(22);
  expect(state().isDirty(id)).toBe(true);
});

it("uses the committed normalization before a later optimistic edit overlays the settings store", async () => {
  useWorkspace.getState().openSettingsEditor();
  const response = deferred<Settings>();
  vi.mocked(api.updateSettings).mockReturnValueOnce(response.promise);
  edit({ monoFontSize: 999 });
  const operation = state().save(id);
  await vi.waitFor(() => expect(api.updateSettings).toHaveBeenCalledOnce());
  const later = useSettings.getState().update({ monoFontSize: 26 });
  response.resolve({ ...saved, monoFontSize: 32 });
  expect(await operation).toBe(true);
  expect(JSON.parse(entry().baseline).appearance.monoFontSize).toBe(32);
  expect(JSON.parse(entry().content).appearance.monoFontSize).toBe(32);
  await later;
});

it("rejects stale settings edits and explicitly replaces only edited keys after a fresh review", async () => {
  useWorkspace.getState().openSettingsEditor();
  edit({ monoFontSize: 21 });
  saved = { ...saved, monoFontSize: 24, theme: "light" };
  useSettings.getState().applyRemote(saved);
  expect(await state().save(id)).toBe(false);
  expect(entry().saveConflict).toBe(true);
  expect(JSON.parse(entry().content).appearance.monoFontSize).toBe(21);
  const disk = {
    content: JSON.stringify(settingsJsonSnapshot(saved), null, 2),
    encoding: "utf-8" as const,
    bom: false,
  };
  expect(await state().resolveConflict(editorDocument(id)!, disk, "replace")).toBe(true);
  expect(saved.monoFontSize).toBe(21);
  expect(saved.theme).toBe("light");
  expect(api.updateSettings).toHaveBeenLastCalledWith({ monoFontSize: 21 }, { monoFontSize: 24 });
});

it("fences a replaced generation from pending save completion and stale comparison actions", async () => {
  useWorkspace.getState().openSettingsEditor();
  const response = deferred<Settings>();
  vi.mocked(api.updateSettings).mockReturnValueOnce(response.promise);
  edit({ monoFontSize: 21 });
  const previous = editorDocument(id)!;
  const operation = state().save(id);
  await vi.waitFor(() => expect(api.updateSettings).toHaveBeenCalledOnce());
  state().discard(id);
  useWorkspace.getState().openSettingsEditor();
  response.resolve({ ...saved, monoFontSize: 21 });
  expect(await operation).toBe(false);
  expect(entry().baseline).toBe(entry().content);
  expect(
    await state().resolveConflict(
      previous,
      { content: "{}", encoding: "utf-8", bom: false },
      "replace",
    ),
  ).toBe(false);
});

it("confirms dirty close and restores the unique settings origin from workspace and persisted draft", async () => {
  useWorkspace.getState().openSettingsEditor();
  edit({ monoFontSize: 21 });
  closeTab(useWorkspace.getState().tabs.find((tab) => tab.id === id)!);
  expect(useDialogs.getState().dialog.kind).toBe("confirm");
  expect(state().entries[id]).toBeDefined();
  useDialogs.getState().close();
  const records = workspaceRecords();
  const draft = {
    id: entry().documentId!,
    source: { kind: "settings" as const },
    path: SETTINGS_EDITOR_PATH,
    baseline: entry().baseline,
    content: entry().content,
    encoding: "utf-8" as const,
    bom: false,
  };
  state().discard(id);
  useWorkspace.setState({ tabs: [] });
  useWorkspace.getState().hydrate(records);
  expect(entry().origin).toEqual({ kind: "settings" });
  useWorkspace.getState().restoreEditorDraft(draft);
  expect(entry().content).toBe(draft.content);
  expect(entry().recovered).toBe(true);
  expect(useWorkspace.getState().tabs.filter((tab) => tab.id === id)).toHaveLength(1);
  expect(state().changeSaveEncoding(id, "utf-16le")).toBe(false);
  expect(await state().reopen(id, "utf-16le")).toBe(false);
  expect(api.localReadText).not.toHaveBeenCalled();
});

it("persists and reloads draft recovery with the settings source and virtual identity", async () => {
  vi.spyOn(api, "editorDraftsRead").mockResolvedValue({ revision: "", drafts: [] });
  vi.spyOn(api, "editorDraftsSave").mockResolvedValue("next");
  useSettings.setState({ settings: { ...saved, editorDraftRecovery: true } });
  useWorkspace.getState().openSettingsEditor();
  edit({ monoFontSize: 21 });
  stop = await startDraftRecovery(new AbortController().signal, false);
  await flushEditorDrafts();
  expect(api.editorDraftsSave).toHaveBeenCalledWith("", [
    expect.objectContaining({ source: { kind: "settings" }, path: SETTINGS_EDITOR_PATH }),
  ]);
  const retained = vi.mocked(api.editorDraftsSave).mock.calls[0]![1];
  stop();
  stop = undefined;
  state().discard(id);
  useWorkspace.setState({ tabs: [] });
  vi.mocked(api.editorDraftsRead).mockResolvedValue({ revision: "next", drafts: retained });
  stop = await startDraftRecovery(new AbortController().signal, false);
  expect(entry()).toMatchObject({ origin: { kind: "settings" }, recovered: true });
  expect(JSON.parse(entry().content).appearance.monoFontSize).toBe(21);
  expect(api.localReadText).not.toHaveBeenCalled();
});

it("supports partial JSON documents and adding a known key omitted by an earlier save", async () => {
  useWorkspace.getState().openSettingsEditor();
  state().change(id, '{"appearance":{"monoFontSize":21}}');
  expect(await state().save(id)).toBe(true);
  saved = { ...saved, theme: "dark" };
  useSettings.getState().applyRemote(saved);
  state().change(id, '{"appearance":{"monoFontSize":21,"theme":"light"}}');
  expect(await state().save(id)).toBe(true);
  expect(api.updateSettings).toHaveBeenLastCalledWith({ theme: "light" }, { theme: "dark" });
  expect(state().isDirty(id)).toBe(false);
});

it("migrates a recovered flat draft to the tree while preserving owner conflicts", async () => {
  useWorkspace.getState().openSettingsEditor();
  const baseline = JSON.stringify({ theme: saved.theme, monoFontSize: saved.monoFontSize });
  const content = JSON.stringify({ theme: saved.theme, monoFontSize: 21 });
  useEditors.setState({ entries: { [id]: { ...entry(), baseline, content, recovered: true } } });
  saved = { ...saved, theme: "light", monoFontSize: 24 };
  useSettings.getState().applyRemote(saved);
  expect(await state().save(id)).toBe(false);
  expect(entry().content).toBe(content);
  expect(entry().saveConflict).toBe(true);
  expect(
    await state().resolveConflict(
      editorDocument(id)!,
      {
        content: JSON.stringify(settingsJsonSnapshot(saved), null, 2),
        encoding: "utf-8",
        bom: false,
      },
      "replace",
    ),
  ).toBe(true);
  expect(api.updateSettings).toHaveBeenLastCalledWith({ monoFontSize: 21 }, { monoFontSize: 24 });
  expect(JSON.parse(entry().content).appearance).toMatchObject({
    theme: "light",
    monoFontSize: 21,
  });
  expect(JSON.parse(entry().content)).not.toHaveProperty("monoFontSize");
  expect(state().isDirty(id)).toBe(false);
});

it("rewrites successful legacy saves as grouped JSON and preserves structured formatting", async () => {
  useWorkspace.getState().openSettingsEditor();
  state().change(id, JSON.stringify({ theme: saved.theme, monoFontSize: 21 }));
  expect(await state().save(id)).toBe(true);
  expect(JSON.parse(entry().content)).toEqual({
    appearance: { theme: saved.theme, monoFontSize: 21 },
  });
  const formatted = '{ "appearance": { "monoFontSize": 22, "theme": "light" } }';
  state().change(id, formatted);
  expect(await state().save(id)).toBe(true);
  expect(entry().content).toBe(formatted);
});

it("saves plugin host choices under plugins and rejects duplicate aliases before writing", async () => {
  useWorkspace.getState().openSettingsEditor();
  state().change(
    id,
    JSON.stringify({
      plugins: {
        uiProviders: {
          "preferences.editor": {
            pluginId: "demo.plugin",
            viewId: "editor.preferences",
          },
        },
        mountHostDetailsSelection: null,
      },
    }),
  );
  expect(await state().save(id)).toBe(true);
  expect(api.updateSettings).toHaveBeenLastCalledWith(
    {
      uiProviders: {
        "preferences.editor": { pluginId: "demo.plugin", viewId: "editor.preferences" },
      },
    },
    { uiProviders: {} },
  );
  expect(JSON.parse(entry().content).plugins.uiProviders["preferences.editor"]).toEqual({
    pluginId: "demo.plugin",
    viewId: "editor.preferences",
  });
  vi.mocked(api.updateSettings).mockClear();
  const duplicate = '{"appearance":{"theme":"dark"},"theme":"light"}';
  state().change(id, duplicate);
  expect(await state().save(id)).toBe(false);
  expect(entry().content).toBe(duplicate);
  expect(api.updateSettings).not.toHaveBeenCalled();
});
