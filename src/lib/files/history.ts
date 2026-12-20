/** Host-private history entries, scoped to an exact filesystem destination. */
export type FileHistoryEntry = {
  id: string;
  kind: "move" | "delete";
  original: string;
  current: string;
  createdAt: number;
  pending: boolean;
  undoing: boolean;
  applied?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  forgetting?: boolean;
  steps: { from: string; to: string }[];
};
