import { api } from "@/lib/api/ipc";
import { createInvalidatedListStore } from "@/lib/data/invalidatedListStore";
import { domainEvents } from "@/lib/events/domain";

const HISTORY_LIMIT = 100;

// History can also be populated by plugins. Never forward control sequences,
// invisible formatting or line breaks as keyboard input.
export function isSuggestionCommand(command: string) {
  return (
    command.length > 0 &&
    command.length <= 160 &&
    command === command.trim() &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(command)
  );
}

export const localSuggestionHistory = {
  async read(hostId: string) {
    const entries = await api.historyList(hostId, HISTORY_LIMIT);
    const commands = new Set<string>();
    for (const entry of entries.slice(0, HISTORY_LIMIT)) {
      if (entry.hostId === hostId && isSuggestionCommand(entry.command))
        commands.add(entry.command);
    }
    return [...commands];
  },
  subscribe: domainEvents.onHistory,
};

/** Scope reads and invalidations to the active terminal's lifetime. */
export function watchSuggestionHistory(
  history: typeof localSuggestionHistory,
  hostId: string,
  update: (commands: readonly string[]) => void,
) {
  const lifetime = new AbortController();
  const store = createInvalidatedListStore(
    () => history.read(hostId),
    () => {}, // History is optional. Built-ins remain available on read failures.
  );
  const unsubscribe = store.subscribe(() => {
    const { busy, error, entries } = store.getSnapshot();
    update(busy || error ? [] : (entries ?? []));
  });
  void history
    .subscribe(({ hostId: changed }) => {
      if (!changed || changed === hostId) store.refresh();
    }, lifetime.signal)
    .catch(() => undefined);
  const stop = store.start();
  return () => {
    lifetime.abort();
    unsubscribe();
    stop();
  };
}
