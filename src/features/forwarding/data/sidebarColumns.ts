import { useMemo, useSyncExternalStore } from "react";
import type { HostColumnControls } from "@/components/layout/hosts/HostTable";
import { notifyError } from "@/lib/api/errors";
import { habitStorage, subscribeHabits } from "@/lib/habits/storage";
import {
  changeHostColumns,
  defaultHostListPreferences,
  type HostListPreferences,
} from "@/lib/hosts/columns";
import { useSettings } from "@/store/preferences/settings";

const storageKey = "tunnelde.panels.forwarding.columns";
const columnKeys = defaultHostListPreferences().order;
const read = () => habitStorage.getItem(storageKey);

function columnsForForwarding(value: HostListPreferences): HostListPreferences {
  const known = (key: string) => columnKeys.includes(key);
  const order = [...new Set([...value.order.filter(known), ...columnKeys])];
  const hidden = value.hidden.filter((key) => key !== "name" && known(key));
  const widths = Object.fromEntries(
    Object.entries(value.widths).filter(([key, width]) => known(key) && Number.isFinite(width)),
  );
  const sort =
    value.sort && known(value.sort.key) && ["asc", "desc"].includes(value.sort.direction)
      ? { key: value.sort.key, direction: value.sort.direction }
      : null;
  return { view: value.view === "table" ? "table" : "tree", order, hidden, widths, sort };
}

function readPreferences(raw: string | null, fallback: HostListPreferences) {
  if (raw) {
    try {
      return columnsForForwarding(JSON.parse(raw));
    } catch {
      // Ignore malformed local state without overwriting it on read.
    }
  }
  return columnsForForwarding(fallback);
}

/** Start with the user's host layout. Changes here apply only to the forwarding list. */
export function useForwardingColumns(): HostColumnControls {
  const initial = useSettings((state) => state.settings.hostList);
  const raw = useSyncExternalStore(subscribeHabits, read);
  const preferences = useMemo(() => readPreferences(raw, initial), [raw, initial]);
  return {
    preferences,
    async run(command) {
      try {
        const next = changeHostColumns(readPreferences(read(), initial), command);
        habitStorage.setItem(storageKey, JSON.stringify(next));
        return true;
      } catch (error) {
        notifyError(error, { domain: "forwardingHosts", operation: "columns" });
        return false;
      }
    },
  };
}
