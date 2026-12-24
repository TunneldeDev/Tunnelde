import type { Host } from "@/lib/api/types";
import { HostEditor } from "@/features/hosts/editor/HostEditor";
import { useWorkspace } from "@/store/workspace";
import { openHostEditor } from "@/store/workspace/hostEditor";
import { useDialogs } from "@/store/ui/dialogs";
import { DialogHost } from "@/features/dialogs/DialogHost";
export function begin(host: Host | null) {
  useDialogs.getState().close();
  useWorkspace.setState(useWorkspace.getInitialState());
  openHostEditor(host);
}
export const editing = () => !!useWorkspace.getState().tabs[0]?.hostEdit;
export function Fixture() {
  const tab = useWorkspace((s) => s.tabs[0]);
  return (
    <>
      {tab?.hostEdit && <HostEditor tabId={tab.id} edit={tab.hostEdit} />}
      <DialogHost />
    </>
  );
}
