import { create } from "zustand";
import type { MenuAction } from "@/components/ui/overlay/menuTypes";

export type MenuItem = MenuAction;

export interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
  trigger?: HTMLElement | null;
  label?: string;
}

interface ContextMenuStore {
  menu: MenuState | null;
  open: (
    x: number,
    y: number,
    items: MenuItem[],
    trigger?: HTMLElement | null,
    label?: string,
  ) => void;
  close: (restoreFocus?: boolean) => void;
}

export const useContextMenu = create<ContextMenuStore>((set, get) => ({
  menu: null,

  open: (x, y, items, trigger, label) => {
    if (items.length === 0) {
      set({ menu: null });
      return;
    }
    const active = typeof document === "undefined" ? null : document.activeElement;
    const previousTrigger =
      active instanceof HTMLElement && active.closest('[role="menu"]')
        ? get().menu?.trigger
        : active;
    set({
      menu: {
        x,
        y,
        items,
        label,
        trigger: trigger ?? (previousTrigger instanceof HTMLElement ? previousTrigger : null),
      },
    });
  },

  close: (restoreFocus = true) => {
    const trigger = get().menu?.trigger;
    set({ menu: null });
    if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
  },
}));
