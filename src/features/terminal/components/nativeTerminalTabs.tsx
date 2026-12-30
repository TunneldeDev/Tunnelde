import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import type { PanelLease } from "@/lib/panels/native/windowProtocol";
import { useWindowViews, type WindowViewRecord } from "@/lib/panels/native/windowViews";
import { terminalTabTitle } from "@/store/workspace/terminalAlias";
import { TerminalAliasDialog } from "./TerminalAliasDialog";

type Title = { key: string; title: string; alias?: string };
const useTitles = create<{ titles: Record<string, Title> }>(() => ({ titles: {} }));

// The satellite tab strip has no workspace store. Only retain display text
// for this renderer, never the SSH session or access to its terminal stream.
export function useNativeTerminalTitle(
  { key, panelId, controller }: WindowViewRecord,
  title?: string,
  alias?: string,
) {
  useEffect(() => {
    const current = useWindowViews.getState().entries.get(panelId);
    if (!title || current?.key !== key || current.controller !== controller) return;
    const entry = { key, title, alias };
    useTitles.setState((state) => ({ titles: { ...state.titles, [panelId]: entry } }));
    return () => {
      useTitles.setState((state) => {
        if (state.titles[panelId] !== entry) return state;
        const titles = { ...state.titles };
        delete titles[panelId];
        return { titles };
      });
    };
  }, [key, panelId, controller, title, alias]);
}

type Target = { key: string; lease: PanelLease };

function owns(record: WindowViewRecord | undefined, { key, lease }: Target) {
  return (
    record?.key === key &&
    !record.failed &&
    !record.moving &&
    !record.staged &&
    record.lease?.generation === lease.generation &&
    record.lease.windowId === lease.windowId &&
    record.panelId === lease.panelId
  );
}

export function useSatelliteTerminalTabs(client: PanelWindowClient | null) {
  const { t } = useTranslation();
  const titles = useTitles((state) => state.titles);
  const [target, setTarget] = useState<Target | null>(null);
  const current = useWindowViews((state) => target && state.entries.get(target.lease.panelId));
  const entry = target && titles[target.lease.panelId];
  const valid = target && current && owns(current, target) && entry?.key === target.key;
  useEffect(() => {
    if (target && !valid) setTarget(null);
  }, [target, valid]);
  return {
    tab(record: WindowViewRecord) {
      const data = titles[record.panelId];
      if (!data || data.key !== record.key) return { title: "Terminal" };
      const next = record.lease && { key: record.key, lease: record.lease };
      return {
        title: data.alias ?? data.title,
        tooltip: terminalTabTitle(data.title, data.alias),
        actions:
          next && owns(record, next)
            ? [{ label: t("tab.renameTerminal"), onSelect: () => setTarget(next) }]
            : [],
      };
    },
    dialog: valid && client && (
      <TerminalAliasDialog
        key={target.key}
        alias={entry.alias}
        title={entry.title}
        save={(alias) => {
          const { lease } = target;
          if (!owns(useWindowViews.getState().entries.get(lease.panelId), target))
            throw new Error("panel.window.staleOwner");
          return client.action(lease, {
            kind: "terminal",
            command: { operation: "setAlias", alias },
          });
        }}
        close={() => setTarget(null)}
      />
    ),
  };
}
