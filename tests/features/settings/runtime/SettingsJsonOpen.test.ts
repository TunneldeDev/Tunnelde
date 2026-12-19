import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openSettingsJsonEditor } from "@/features/settings/data/openSettingsJson";
import { useWorkspace } from "@/store/workspace";
import { useEditors } from "@/store/editors";
import { SETTINGS_EDITOR_ID } from "@/store/editors/settingsDocument";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { useEditorWindowRegistrations } from "@/features/editor/runtime/editorWindowRegistration";
const client = vi.hoisted(() => ({ show: vi.fn(async () => {}), focus: vi.fn(async () => {}) }));
vi.mock("@/app/windows/panelWindows", () => ({ mainPanelWindowClient: () => client }));
beforeEach(() => {
  useEditors.getState().discard(SETTINGS_EDITOR_ID);
  useWorkspace.setState({
    tabs: [],
    panes: [{ id: "pane-1", tabIds: [], activeId: null }],
    activeId: null,
    activePaneId: "pane-1",
    layout: { kind: "pane", paneId: "pane-1" },
  });
  usePanelWindows.setState({ snapshot: { windows: [], panels: [], transfers: [] } });
  useEditorWindowRegistrations.setState({ entries: new Map() });
  client.show.mockClear();
  client.focus.mockClear();
});
afterEach(() => useEditors.getState().discard(SETTINGS_EDITOR_ID));
it("opens and reveals the unique main-owned settings JSON editor", async () => {
  useWorkspace.getState().openSettingsEditor();
  useWorkspace.getState().hideTab(SETTINGS_EDITOR_ID);
  await openSettingsJsonEditor();
  expect(useWorkspace.getState().tabs[0]?.hidden).toBe(false);
  expect(useWorkspace.getState().activeId).toBe(SETTINGS_EDITOR_ID);
  expect(client.show).toHaveBeenCalledOnce();
  expect(useEditors.getState().entries[SETTINGS_EDITOR_ID]?.origin).toEqual({ kind: "settings" });
});
it("focuses the existing native editor owner while preserving its hidden main tab and draft", async () => {
  useWorkspace.getState().openSettingsEditor();
  useWorkspace.getState().hideTab(SETTINGS_EDITOR_ID);
  useEditors.getState().change(SETTINGS_EDITOR_ID, "retained draft");
  useEditorWindowRegistrations.setState({
    entries: new Map([[SETTINGS_EDITOR_ID, "editor-view:settings"]]),
  });
  usePanelWindows.setState({
    snapshot: {
      windows: [],
      transfers: [],
      panels: [{ panelId: "editor-view:settings", windowId: "satellite", generation: 4 }],
    },
  });
  await openSettingsJsonEditor();
  expect(client.focus).toHaveBeenCalledWith("editor-view:settings");
  expect(client.show).not.toHaveBeenCalled();
  expect(useWorkspace.getState().tabs).toHaveLength(1);
  expect(useWorkspace.getState().tabs[0]?.hidden).toBe(true);
  expect(useEditors.getState().entries[SETTINGS_EDITOR_ID]?.content).toBe("retained draft");
});
