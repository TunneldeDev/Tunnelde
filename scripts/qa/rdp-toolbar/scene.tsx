// Use the application's complete stylesheet cascade, including shared controls.
import "virtual:production-styles";
import "@/features/rdp/rdp.css";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { setLanguage } from "@/i18n/i18n";
import { RdpToolbar } from "@/features/rdp/RdpToolbar";
import type { RdpDisplay } from "@/features/rdp/display";
import { remoteDesktopTitle } from "@/lib/session/workspace/remoteDesktopTitle";

const params = new URLSearchParams(window.location.search);
await setLanguage(params.get("language") === "de-DE" ? "de-DE" : "zh-CN");
document.documentElement.dataset.theme = params.get("theme") ?? "dark";

function Scene() {
  const page = useRef<HTMLElement>(null);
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
      <div className="rdp-surface">
        <output aria-label="Mock action">{action}</output>
        <output aria-label="Mock display">{display}</output>
        <button onClick={() => setStatus("reconnecting")}>Mock recovery</button>
      </div>
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <div className="app">
    <div className="panel" style={{ height: "100%" }}>
      <Scene />
    </div>
  </div>,
);
