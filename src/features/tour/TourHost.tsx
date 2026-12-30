import { lazy, Suspense, useEffect } from "react";
import { useSecurity } from "@/features/security/api";
import { closeTour, useTour } from "./state";

const TourDialog = lazy(() => import("./TourDialog"));

export function TourHost() {
  const open = useTour((state) => state.open);
  const locked = useSecurity((state) => state.status?.locked);
  useEffect(() => {
    if (locked && open) closeTour();
  }, [locked, open]);
  if (!open || locked) return null;
  return (
    <Suspense fallback={null}>
      <TourDialog />
    </Suspense>
  );
}
