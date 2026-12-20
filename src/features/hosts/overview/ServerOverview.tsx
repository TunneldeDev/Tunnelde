import { CheckCircle2, Circle, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HostSearch } from "@/components/layout/hosts/HostSearch";
import { Button } from "@/components/ui/form/Button";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { matchesHostQuery, parseHostQuery } from "@/lib/hosts/query";
import { useSsh } from "@/store/session/ssh";
import { useHostPanel } from "../panel/context";
import { serverEndpoint, serverRows, type ServerBatch, type ServerRow } from "./serverBatch";
import { CommandDialog } from "../commands/CommandDialog";
import { BatchReview } from "./BatchReview";
import { ServerLoad } from "./ServerLoad";
import "./serverOverview.css";

function ServerStatus({ row }: { row: ServerRow }) {
  const { t } = useTranslation();
  if (row.busy)
    return (
      <span className="server-overview__status">
        <LoaderCircle size={13} />
        {t(row.busy === "connecting" ? "connect.connecting" : "connections.disconnecting")}
      </span>
    );
  return row.sessions.length ? (
    <span className="server-overview__status is-connected">
      <CheckCircle2 size={13} />
      {t("connections.sessions", { count: row.sessions.length })}
    </span>
  ) : (
    <span className="server-overview__status">
      <Circle size={12} />
      {t("serverOverview.disconnected")}
    </span>
  );
}

export function ServerOverview({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { data } = useHostPanel();
  const sessions = useSsh((state) => state.sessions);
  const closing = useSsh((state) => state.disconnectingSessionIds);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState(new Set<string>());
  const [batch, setBatch] = useState<ServerBatch | null>(null);

  const [commands, setCommands] = useState<ServerRow[] | null>(null);
  const [commandDraft, setCommandDraft] = useState("");

  if (commands)
    return (
      <CommandDialog
        rows={commands}
        initialCommand={commandDraft}
        onBack={(result) => {
          if ("retry" in result) {
            setSelection(new Set(result.retry));
            setCommandDraft("");
          } else {
            setCommandDraft(result.draft);
          }
          setCommands(null);
        }}
        onClose={onClose}
      />
    );

  if (batch)
    return (
      <BatchReview
        batch={batch}
        onClose={onClose}
        onBack={(retry) => {
          if (retry) setSelection(new Set(retry));
          setBatch(null);
        }}
      />
    );

  const parsed = parseHostQuery(query);
  const rows = serverRows(data, sessions, closing);
  const visible = rows.filter(({ host }) => matchesHostQuery(host, parsed));
  const available = visible.filter((row) => !row.busy);
  const selected = available.filter((row) => selection.has(row.revision));
  const connect = selected.filter((row) => !row.sessions.length);
  const disconnect = selected.filter((row) => row.sessions.length);
  const allSelected = selected.length === available.length;
  const toggle = (revision: string) => {
    const next = new Set(selection);
    if (next.has(revision)) next.delete(revision);
    else next.add(revision);
    setSelection(next);
  };
  return (
    <Dialog
      open
      className="server-overview"
      width={914}
      title={t("serverOverview.title")}
      help={t("serverOverview.scope")}
      closeLabel={t("common.close")}
      onClose={onClose}
      footer={
        <>
          <div className="server-overview__selection">
            <Button
              size="sm"
              variant="ghost"
              disabled={!available.length}
              onClick={() =>
                setSelection(new Set(allSelected ? [] : available.map((row) => row.revision)))
              }
            >
              {t(
                allSelected && available.length
                  ? "connections.clearSelection"
                  : "connections.selectVisible",
              )}
            </Button>
            <span role="status">{t("connections.selected", { count: selected.length })}</span>
          </div>
          <Button
            variant="secondary"
            disabled={!selected.length}
            onClick={() => setCommands(selected)}
          >
            {t("batchCommand.title")} ({selected.length})
          </Button>
          <Button
            variant="ghost-danger"
            disabled={!disconnect.length}
            onClick={() => setBatch({ action: "disconnect", rows: disconnect })}
          >
            {t("terminal.disconnect")} ({disconnect.length})
          </Button>
          <Button
            variant="primary"
            disabled={!connect.length}
            onClick={() => setBatch({ action: "connect", rows: connect })}
          >
            {t("terminal.connect")} ({connect.length})
          </Button>
        </>
      }
    >
      <div className="server-overview__toolbar">
        <HostSearch
          query={query}
          onChange={(next) => {
            setQuery(next);
            setSelection(new Set());
          }}
        />
        <strong>
          {t("serverOverview.summary", {
            total: visible.length,
            connected: visible.filter((row) => row.sessions.length).length,
          })}
        </strong>
      </div>
      <div className="server-overview__cards">
        {visible.map((row) => (
          <label className="server-overview__card" key={row.revision}>
            <input
              type="checkbox"
              className="td-checkbox"
              checked={!row.busy && selection.has(row.revision)}
              disabled={!!row.busy}
              onChange={() => toggle(row.revision)}
            />
            <span className="server-overview__identity">
              <span className="server-overview__heading">
                <strong>{row.host.name}</strong>
                <ServerStatus row={row} />
              </span>
              {row.group && <span>{row.group}</span>}
              <code>
                {row.host.username && `${row.host.username}@`}
                <wbr />
                {serverEndpoint(row.host)}
              </code>
            </span>
            <ServerLoad row={row} />
          </label>
        ))}
        {!visible.length && (
          <p className="dialog-text">{t(rows.length ? "sidebar.noResults" : "sidebar.empty")}</p>
        )}
      </div>
    </Dialog>
  );
}
