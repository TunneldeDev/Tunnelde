// The browser runner resolves this from main.tsx so the production cascade stays shared.
import "virtual:production-styles";
import "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { useQuickAccess } from "@/store/quickAccess";
import { useWorkspace } from "@/store/workspace";

function Scene() {
  const active = useWorkspace((state) => state.activeId);
  return (
    <>
      <button onClick={() => useQuickAccess.getState().show(">")}>Open command palette</button>
      <output aria-label="Active page">{active}</output>
      <CommandPalette />
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Scene />);
