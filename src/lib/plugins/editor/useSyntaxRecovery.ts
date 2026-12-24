import { useEffect, useState } from "react";

/** Returning to a visible window is new demand, even for an unchanged document.
 * This is a scheduling hint only; provider selection and calls still own auth. */
export function useSyntaxRecovery(enabled: boolean) {
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const recover = () => {
      if (document.visibilityState !== "hidden") setEpoch((current) => current + 1);
    };
    window.addEventListener("focus", recover);
    document.addEventListener("visibilitychange", recover);
    return () => {
      window.removeEventListener("focus", recover);
      document.removeEventListener("visibilitychange", recover);
    };
  }, [enabled]);
  return epoch;
}
