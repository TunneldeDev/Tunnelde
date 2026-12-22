import "virtual:production-styles";
import "@/features/rdp/rdp.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { setLanguage } from "@/i18n/i18n";
import { RdpLoginForm } from "@/features/rdp/RdpLoginForm";
import { DEFAULT_RDP_OPTIONS } from "@/features/rdp/options";
import type { RdpDisplay } from "@/features/rdp/display";

const params = new URLSearchParams(window.location.search);
await setLanguage(params.get("language") === "de-DE" ? "de-DE" : "en-US");
document.documentElement.dataset.theme = params.get("theme") ?? "dark";

function Scene() {
  const [draft, setDraft] = useState({
    host: "long-desktop-address-".repeat(10) + ".example.invalid",
    port: "3389",
    username: "long-username-".repeat(20),
    domain: "long-domain-".repeat(20),
  });
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [options, saveOptions] = useState(DEFAULT_RDP_OPTIONS);
  const [display, onDisplayChange] = useState<RdpDisplay>("custom");
  return (
    <section className="rdp-page" style={{ height: "100%" }}>
      <div className="rdp-connection">
        <RdpLoginForm
          sessionId="layout"
          {...{
            draft,
            setDraft,
            password,
            setPassword,
            remember,
            setRemember,
            options,
            saveOptions,
            display,
            onDisplayChange,
          }}
          savedTarget={
            params.has("oneTime")
              ? null
              : {
                  hostId: "saved",
                  protocol: "rdp",
                  host: draft.host,
                  port: 3389,
                  username: draft.username,
                }
          }
          snapshot={{
            sessionId: "layout",
            generation: 1,
            revision: 0,
            status: "disconnected",
            error: null,
            certificate: null,
          }}
          pending={false}
          ready={!params.has("loading")}
          profileReady={!params.has("loading")}
          formError=""
          onConnect={(event) => event.preventDefault()}
        />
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
