import { HISTORY_SEARCH_FIELDS } from "@/lib/search/definitions";
import { CircleAlert, Play, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "@/components/ui/form/Button";
import { SearchToolbar } from "@/components/ui/layout/SearchToolbar";
import { matchesSearch, matchesSearchDate, parseSearchQuery } from "@/lib/search/query";
import { EmptyState } from "@/components/ui/display/Misc";
import { encodeBase64 } from "@/lib/text/base64";
import { notifyHistoryChanged, recordTerminalCommand } from "@/lib/session/history";
import { presentError, translateError } from "@/lib/api/errors";
import { formatRelative } from "@/lib/text/format";
import { domainEvents } from "@/lib/events/domain";
import { api } from "@/lib/api/ipc";
import type { HistoryEntry } from "@/lib/api/types";
import { useDialogs } from "@/store/ui/dialogs";
import { useSsh } from "@/store/session/ssh";
import { toast } from "@/store/ui/toasts";
import { HistorySurface } from "./HistorySurface";
import { createHistoryStore } from "./historyStore";
import "./history.css";

const NO_ENTRIES: readonly HistoryEntry[] = Object.freeze([]);

export function HistoryPage({ sessionId }: { sessionId: string }) {
  const { t, i18n } = useTranslation();
  const session = useSsh((state) => state.sessions.find((item) => item.id === sessionId) ?? null);
  const confirm = useDialogs((state) => state.confirm);
  const [query, setQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const insertHint = useId();
  const hostId = session?.hostId ?? null;
  const store = useMemo(
    () =>
      createHistoryStore(
        () => (hostId ? api.historyList(hostId, 500) : Promise.resolve([])),
        (error) => toast(presentError(error), "error"),
      ),
    [hostId],
  );
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const entries = snapshot.entries;

  useEffect(() => {
    if (!hostId) return;
    const lifetime = new AbortController();
    void domainEvents.onHistory(({ hostId: changedHost }) => {
      if (!changedHost || changedHost === hostId) store.refresh();
    }, lifetime.signal);
    const stop = store.start();
    return () => {
      lifetime.abort();
      stop();
    };
  }, [hostId, store]);

  if (!session) {
    return (
      <div className="page">
        <EmptyState title={t("ssh.sessionEnded")} />
      </div>
    );
  }

  const search = parseSearchQuery(query, HISTORY_SEARCH_FIELDS);
  const filtered = (hostId ? (entries ?? NO_ENTRIES) : NO_ENTRIES).filter((entry) =>
    matchesSearch(search, entry.command, {
      command: (value) => entry.command.toLocaleLowerCase().includes(value),
      date: (value) => matchesSearchDate(entry.executedAt, value),
    }),
  );

  const validate = () => {
    const current = useSsh.getState().sessions.find((item) => item.id === session.id);
    return current?.hostId === hostId && store.getSnapshot() === snapshot;
  };
  const insert = async (entry: Readonly<HistoryEntry>, execute = true) => {
    if (!validate() || snapshot.busy || snapshot.error) throw new Error("plugin.history.changed");
    await api.sshWrite(session.id, encodeBase64(`\u0015${entry.command}${execute ? "\r" : ""}`));
    if (execute) await recordTerminalCommand(session.hostId, entry.command);
  };
  const remove = async (entry: Readonly<HistoryEntry>) => {
    if (!validate() || snapshot.busy || snapshot.error) throw new Error("plugin.history.changed");
    await api.historyDelete(entry.id);
    notifyHistoryChanged(session.hostId);
  };

  const clear = (authorize: () => void = () => {}) => {
    confirm({
      title: t("history.clearTitle"),
      body: t("history.clearBody", { name: session.title }),
      confirmLabel: t("history.clear"),
      danger: true,
      onConfirm: async () => {
        try {
          authorize();
          // Recheck the session when the user confirms, not only when opening the dialog.
          if (useSsh.getState().sessions.find((item) => item.id === session.id)?.hostId !== hostId)
            throw new Error("plugin.history.changed");
          await api.historyClear(session.hostId);
          notifyHistoryChanged(session.hostId);
        } catch (error) {
          toast(presentError(error), "error");
        }
      },
    });
  };

  const locale = i18n.resolvedLanguage ?? "en-US";
  const error = snapshot.error ? translateError(snapshot.error) : null;
  let status = "";
  if (hostId && snapshot.busy) {
    status = t("common.loading");
  } else if (!error) {
    if (!entries?.length) status = t("history.empty");
    else if (!filtered.length) status = t("common.noResults");
    else status = t("history.count", { count: filtered.length });
  }

  return (
    <div className="history-page">
      <SearchToolbar
        as="header"
        className="history-head"
        value={query}
        inputRef={searchInput}
        spellCheck={false}
        placeholder={t("history.search")}
        aria-label={t("history.search")}
        onChange={setQuery}
        fields={HISTORY_SEARCH_FIELDS}
        status={<span role="status">{status}</span>}
        actions={
          <Button
            variant="ghost"
            size="sm"
            leading={<Trash2 size={13} />}
            disabled={snapshot.busy || !!snapshot.error || !entries || entries.length === 0}
            onClick={() => clear()}
          >
            {t("history.clearTitle")}
          </Button>
        }
      />

      {error ? (
        <div className="history-error" role="alert">
          <CircleAlert size={14} aria-hidden="true" />
          <span>{error}</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              searchInput.current?.focus({ preventScroll: true });
              store.refresh();
            }}
          >
            {t("common.retry")}
          </Button>
        </div>
      ) : null}
      <HistorySurface
        sessionId={session.id}
        hostId={session.hostId}
        title={session.title}
        query={query}
        entries={filtered}
        busy={snapshot.busy}
        error={error}
        actions={{
          validate,
          setQuery,
          refresh: store.refresh,
          delete: remove,
          requestClear: clear,
          execute: insert,
        }}
      >
        <div className="history-list" aria-busy={snapshot.busy}>
          <span id={insertHint} hidden>
            {t("history.clickHint")}
          </span>
          {filtered.map((entry) => (
            <div className="history-row" key={entry.id}>
              <button
                type="button"
                className="history-row__insert"
                aria-describedby={insertHint}
                title={t("history.clickHint")}
                disabled={snapshot.busy || !!snapshot.error}
                onClick={(event) => {
                  if (event.detail > 1) return;
                  void insert(entry, false).catch((error) => toast(presentError(error), "error"));
                }}
                onDoubleClick={() =>
                  void insert(entry).catch((error) => toast(presentError(error), "error"))
                }
              >
                <code>{entry.command}</code>
              </button>
              <span className="history-row__time">{formatRelative(entry.executedAt, locale)}</span>
              <span className="history-row__actions">
                <IconButton
                  label={t("history.run")}
                  size="sm"
                  disabled={snapshot.busy || !!snapshot.error}
                  onClick={() =>
                    void insert(entry).catch((error) => toast(presentError(error), "error"))
                  }
                >
                  <Play size={13} />
                </IconButton>
                <IconButton
                  label={t("history.delete")}
                  size="sm"
                  danger
                  disabled={snapshot.busy || !!snapshot.error}
                  onClick={() =>
                    void remove(entry).catch((error) => toast(presentError(error), "error"))
                  }
                >
                  <Trash2 size={12} />
                </IconButton>
              </span>
            </div>
          ))}
        </div>
      </HistorySurface>
    </div>
  );
}
