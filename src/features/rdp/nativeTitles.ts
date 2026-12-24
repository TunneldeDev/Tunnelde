import { useEffect } from "react";
import { create } from "zustand";
import { remoteDesktopTitle } from "@/lib/session/workspace/remoteDesktopTitle";
import { useWindowViews, type WindowViewRecord } from "@/lib/panels/native/windowViews";
import type { RdpConnectionTarget } from "@/lib/api/rdp";

interface NativeRdpTitle {
  key: string;
  title: string;
}

// Document-local display metadata only. Never retain the model or login draft.
export const useNativeRdpTitles = create<{ titles: Record<string, NativeRdpTitle> }>(() => ({
  titles: {},
}));

export function useNativeRdpTitle(record: WindowViewRecord, target?: RdpConnectionTarget) {
  const title = target ? remoteDesktopTitle(target) : undefined;
  const { panelId, key, controller } = record;
  useEffect(() => {
    const current = useWindowViews.getState().entries.get(panelId);
    if (!title || current?.key !== key || current.controller !== controller) return;
    const entry = { key, title };
    useNativeRdpTitles.setState((state) => ({ titles: { ...state.titles, [panelId]: entry } }));
    return () => {
      useNativeRdpTitles.setState((state) => {
        // A retired renderer must not remove its replacement's title.
        if (state.titles[panelId] !== entry) return state;
        const titles = { ...state.titles };
        delete titles[panelId];
        return { titles };
      });
    };
  }, [panelId, key, controller, title]);
  return title;
}
