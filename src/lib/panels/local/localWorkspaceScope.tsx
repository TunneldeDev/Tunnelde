import { createContext, useContext, type ReactNode } from "react";
import type { LocalPanelWorkspace } from "./localWorkspace";
import type { MenuAction } from "@/components/ui/overlay/Menu";
import type { PanelPresentation } from "@/store/workspace/panelPresentation";
import type { StoreApi } from "zustand";
import type { FloatingPanelState } from "@/store/workspace/panelPresentation";
export interface LocalPanelScope {
  workspace: LocalPanelWorkspace;
  panelId: string;
  actions?: MenuAction[];
  location: PanelPresentation;
  visible: boolean;
  floating: StoreApi<FloatingPanelState>;
}
const Context = createContext<LocalPanelScope | null>(null);
export const useLocalPanelScope = () => useContext(Context);
export function LocalPanelScopeProvider({
  value,
  children,
}: {
  value: LocalPanelScope;
  children: ReactNode;
}) {
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
