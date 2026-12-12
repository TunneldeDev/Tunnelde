import { mainPanelWindowClient } from "@/app/windows/panelWindows";
import { editorWindowPanelId } from "@/features/editor/runtime/editorWindowRegistration";
import { SETTINGS_EDITOR_ID } from "@/store/editors/settingsDocument";
import { useWorkspace } from "@/store/workspace";
import { usePanelWindows } from "@/store/workspace/panelWindows";

export async function openSettingsJsonEditor(): Promise<void> {
  const client = mainPanelWindowClient();
  const panelId = editorWindowPanelId(SETTINGS_EDITOR_ID);
  const owner = usePanelWindows
    .getState()
    .snapshot.panels.find((panel) => panel.panelId === panelId);
  if (client && panelId && owner?.windowId !== undefined && owner.windowId !== "main") {
    await client.focus(panelId);
    return;
  }
  useWorkspace.getState().openSettingsEditor();
  await client?.show();
}
