import { create } from "zustand";
import type { StepId } from "./catalog";

// Keep only an opaque step ID for the lifetime of this main window.
export const useTour = create<{ open: boolean; last: StepId | null }>(() => ({
  open: false,
  last: null,
}));

export function openTour() {
  useTour.setState({ open: true });
}

export function closeTour() {
  useTour.setState({ open: false });
}
