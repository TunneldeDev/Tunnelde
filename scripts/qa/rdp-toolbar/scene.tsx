// Use the application's complete stylesheet cascade, including shared controls.
import "virtual:production-styles";
import "@/features/rdp/rdp.css";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { setLanguage } from "@/i18n/i18n";
import { RdpToolbar } from "@/features/rdp/RdpToolbar";
import { RdpSurface } from "@/features/rdp/RdpSurface";
import { ToastHost } from "@/components/ui/overlay/Toast";
import { rdpApi, type RdpInputRequest } from "@/lib/api/rdp";
import type { RdpDisplay } from "@/features/rdp/display";
import { remoteDesktopTitle } from "@/lib/session/workspace/remoteDesktopTitle";

const params = new URLSearchParams(window.location.search);
declare global {
  interface Window {
    rdpInput: RdpInputRequest[];
  }
}
window.rdpInput = [];
const mockApi = {
  ...rdpApi,
  frame: async () => new Uint8Array(),
  input: async (_session: string, _generation: number, request: RdpInputRequest) => {
    window.rdpInput.push(request);
  },
};
await setLanguage(params.get("language") === "de-DE" ? "de-DE" : "zh-CN");
document.documentElement.dataset.theme = params.get("theme") ?? "dark";

function Scene() {
  const page = useRef<HTMLElement>(null);
  const toolbar = useRef<HTMLElement>(null);
  const keyboardHintId = "rdp-qa-keyboard-hint";
  const [status, setStatus] = useState<"connecting" | "connected" | "reconnecting">(
    params.get("status") === "reconnecting"
      ? "reconnecting"
      : params.get("status") === "connected"
        ? "connected"
        : "connecting",
  );
  const [display, setDisplay] = useState<RdpDisplay>(
    params.get("display") === "custom" ? "custom" : "window",
  );
  const [fullscreen, setFullscreen] = useState(false);
  const [action, setAction] = useState("");
  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement === page.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  return (
    <section ref={page} className="rdp-page" style={{ height: "100%" }}>
      <RdpToolbar
        ref={toolbar}
        keyboardHintId={keyboardHintId}
        endpoint={remoteDesktopTitle({
          host:
            params.get("host") ??
            (params.has("long")
              ? `${"long-desktop-address-".repeat(10)}.example.invalid`
              : "192.0.2.10"),
          port: params.get("port") ?? 3389,
        })}
        status={status}
        display={display}
        customWidth={3440}
        customHeight={1440}
        onDisplayChange={(value) => setDisplay(value as RdpDisplay)}
        onSettings={() => setAction("settings")}
        onDisconnect={() => setAction("disconnect")}
        onSecureAttention={() => setAction("secure-attention")}
        fullscreen={fullscreen}
        onToggleFullscreen={() => {
          if (document.fullscreenElement) void document.exitFullscreen();
          else void page.current?.requestFullscreen();
        }}
      />
      {params.has("keyboard") ? (
        <RdpSurface
          sessionId="qa-desktop"
          generation={1}
          inputEpoch={0}
          stalledResize={params.has("stalled") ? { id: 9, width: 1920, height: 1080 } : undefined}
          active
          visible
          api={mockApi}
          keyboardHintId={keyboardHintId}
          onFocusToolbar={() => toolbar.current?.focus({ preventScroll: true })}
        />
      ) : (
        <div className="rdp-surface">
          <output aria-label="Mock action">{action}</output>
          <output aria-label="Mock display">{display}</output>
          <button onClick={() => setStatus("reconnecting")}>Mock recovery</button>
        </div>
      )}
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <div className="app">
    <div className="panel" style={{ height: "100%" }}>
      <Scene />
      <ToastHost />
    </div>
  </div>,
);
