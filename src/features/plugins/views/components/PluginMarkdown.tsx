import { api } from "@/lib/api/ipc";
import { presentError } from "@/lib/api/errors";
import { toast } from "@/store/ui/toasts";
import { DeferredMarkdown } from "./DeferredMarkdown";
const openLink = (url: string) => {
  void api.openExternal(url).catch((error) => toast(presentError(error), "error"));
};
export function PluginMarkdown(props: { source: string; panelKey?: string; onReady?(): void }) {
  return <DeferredMarkdown {...props} openLink={openLink} />;
}
