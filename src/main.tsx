import "@xterm/xterm/css/xterm.css";
import "@fontsource/fira-code/latin-400.css";
import "@fontsource/fira-code/latin-500.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@/styles/tokens.css";
import "@/styles/base.css";
import "@/styles/app.css";
import "@/components/layout/workbench.css";
import "@/features/plugins/plugins.css";
import "@/features/settings/settings.css";
import "@/styles/colors.css";
import "@/styles/corners.css";

import { lazy, StrictMode, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";

import "@/i18n/i18n";
import { SecurityBoundary } from "@/features/security/SecurityBoundary";
import { DiagnosticNotice } from "@/components/ui/overlay/DiagnosticNotice";
import { PanelViewBoundary } from "@/lib/panels/state/viewBoundary";
import {
  installGlobalErrorDiagnostics,
  reportError,
  type DiagnosticEvent,
} from "@/lib/diagnostics";

installGlobalErrorDiagnostics();

const container = document.getElementById("root");
if (!container) {
  throw new Error("root container is missing");
}

// Do not even evaluate the main bootstrap module in a satellite document.
const satellite = new URLSearchParams(window.location.search).get("panelWindow") === "1";
const Entry = lazy(() =>
  import.meta.env.DEV &&
  import.meta.env.VITE_TUNNELDE_DEBUGGER === "1" &&
  "__TAURI_INTERNALS__" in window
    ? (async () => {
        if (!satellite) {
          const { invoke } = await import("@tauri-apps/api/core");
          const context = await invoke<{ mode: string }>("debugger_context");
          if (context.mode === "native-mock") (await import("@/debugger/storage")).isolateStorage();
        }
        const { NativeEntry, DebugSatelliteEntry } = await import("@/debugger/native");
        return { default: satellite ? DebugSatelliteEntry : NativeEntry };
      })()
    : satellite
      ? import("@/app/windows/SatelliteApp").then(({ SatelliteApp }) => ({ default: SatelliteApp }))
      : import("@/App").then(({ App }) => ({ default: App })),
);
function openSecuritySettings() {
  void Promise.all([import("@/store/workspace"), import("@/store/workspace/navigation")]).then(
    ([{ useWorkspace }, { useNavigation }]) => {
      useWorkspace.getState().openPage("settings");
      useNavigation.getState().selectSettings("security");
    },
  );
}

function RootFailure({ event }: { event: DiagnosticEvent | null }) {
  useEffect(() => {
    if (!event || satellite || !("__TAURI_INTERNALS__" in window)) return;
    // Bootstrap never reached the normally responsible layout effect. Let the
    // existing main-only readiness command expose this recovery screen.
    void import("@/lib/api/ipc")
      .then(({ api }) => api.mainWindowReady())
      .catch((error) => reportError("startup", "presentFailure", error));
  }, [event]);
  return <DiagnosticNotice event={event} retry={() => window.location.reload()} />;
}

createRoot(container, {
  onCaughtError: (error, info) => {
    // Product boundaries report after commit and attach the resulting event ID.
    if (!(info.errorBoundary instanceof PanelViewBoundary)) {
      reportError("runtime", "react.caught", error, "error", {
        componentStack: info.componentStack ?? undefined,
      });
    }
  },
  onUncaughtError: (error, info) => {
    reportError("runtime", "react.uncaught", error, "error", {
      componentStack: info.componentStack ?? undefined,
    });
  },
}).render(
  <StrictMode>
    <PanelViewBoundary
      domain="runtime"
      operation="renderRoot"
      fallback={(event) => <RootFailure event={event} />}
    >
      <Suspense fallback={<div className="splash" role="status" />}>
        <SecurityBoundary satellite={satellite} onOpenSettings={openSecuritySettings}>
          <Entry />
        </SecurityBoundary>
      </Suspense>
    </PanelViewBoundary>
  </StrictMode>,
);
