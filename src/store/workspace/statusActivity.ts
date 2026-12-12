import { create } from "zustand";

export type StatusActivityKind = "startup" | "plugins" | "marketplace" | "hosts" | "connection";

interface StatusActivityState {
  ready: boolean;
  activities: Record<string, StatusActivityKind>;
  setReady: (ready: boolean) => void;
  begin: (id: string, kind: StatusActivityKind) => () => void;
}

export const useStatusActivity = create<StatusActivityState>((set) => ({
  ready: false,
  activities: {},
  setReady: (ready) => set({ ready }),
  begin: (id, kind) => {
    set((state) => ({ activities: { ...state.activities, [id]: kind } }));
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      set((state) => {
        if (!(id in state.activities)) return state;
        const activities = { ...state.activities };
        delete activities[id];
        return { activities };
      });
    };
  },
}));

let nextActivityId = 0;

export async function trackStatusActivity<T>(
  kind: StatusActivityKind,
  operation: () => Promise<T>,
): Promise<T> {
  const finish = useStatusActivity.getState().begin(`${kind}:${++nextActivityId}`, kind);
  try {
    return await operation();
  } finally {
    finish();
  }
}
