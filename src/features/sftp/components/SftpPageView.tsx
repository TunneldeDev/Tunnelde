/* eslint-disable react-hooks/refs -- The page shell attaches refs returned by its owning hook; callbacks only read them after commit. */
import { EmptyState, StatusDot } from "@/components/ui/display/Misc";
import { Button } from "@/components/ui/form/Button";
import { FileSplitView } from "./FileSplitView";
import type { SftpPageProps } from "./SftpPage";
import type { FilePageServices } from "../runtime/filePageServices";
import { SftpPane } from "../page/SftpPane";
import { useSftpPageModel } from "../page/useSftpPageModel";
import { useSftpPageMutations } from "../page/useSftpPageMutations";
import { useSftpPageSelection } from "../page/useSftpPageSelection";

/** Shared renderer: resources and cross-page effects are injected by its owner. */
export function SftpPageView(props: SftpPageProps & { services: FilePageServices }) {
  const model = useSftpPageModel(props);
  const selection = useSftpPageSelection(model);
  const mutations = useSftpPageMutations(model, selection);
  const { host, openConnect, remotePane, scopeId, session, sessionId, setRemotePane, single, t } =
    model;
  const { chooseSource } = mutations;

  if (!session && !single) {
    return (
      <div className="page">
        <EmptyState
          icon={<StatusDot tone="warn" />}
          title={t("sftp.noSession")}
          action={
            host ? (
              <Button variant="primary" onClick={() => openConnect(host, "sftp")}>
                {t("terminal.connect")}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="sftp-page" ref={model.pageRef}>
      {remotePane ? (
        <model.FileRemoteDialog
          onClose={() => setRemotePane(null)}
          onConnected={(connected) => {
            chooseSource(remotePane, `remote:${connected.id}`);
            setRemotePane(null);
          }}
        />
      ) : null}
      {single ? (
        <div className="sftp-panes sftp-panes--single">
          <SftpPane id="a" model={model} selection={selection} mutations={mutations} />
        </div>
      ) : (
        <FileSplitView
          key={scopeId ?? sessionId}
          storageKey={`tunnelde:file-split:${scopeId ?? session?.hostId ?? sessionId}`}
          left={<SftpPane id="a" model={model} selection={selection} mutations={mutations} />}
          right={<SftpPane id="b" model={model} selection={selection} mutations={mutations} />}
        />
      )}
    </div>
  );
}
