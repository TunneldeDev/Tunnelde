import { HostTransferDialogs } from "../HostTransferDialogs";
import { SshConfigImportDialog } from "@/features/welcome/SshConfigImportDialog";
import { useHostPanelDialogs } from "./execute";
import { ServerOverview } from "../overview/ServerOverview";
/** Coordinator-owned modal drafts survive moving or closing the host list. */
export function HostPanelDialogs() {
  const sshImport = useHostPanelDialogs((state) => state.sshImport);
  const overview = useHostPanelDialogs((state) => state.serverOverview);
  return (
    <>
      <HostTransferDialogs />
      {overview && (
        <ServerOverview onClose={() => useHostPanelDialogs.setState({ serverOverview: false })} />
      )}
      {sshImport ? (
        <SshConfigImportDialog onClose={() => useHostPanelDialogs.setState({ sshImport: false })} />
      ) : null}
    </>
  );
}
