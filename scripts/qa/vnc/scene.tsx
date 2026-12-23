import "virtual:production-styles";
import i18n from "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import { ToastHost } from "@/components/ui/overlay/Toast";
import { VncDesktopPage } from "@/features/vnc/VncDesktopPage";
import { RfbFixture } from "./fixture";

const query = new URLSearchParams(window.location.search);
const saved = query.has("saved");
const fixture = new RfbFixture(query.get("auth") === "fail", query.get("auth") === "target");
let profileLoads = 0;
let connections = 0;
Object.assign(window, { fixture });
mockIPC(async (command, args) => {
  if (command === "desktop_host_profile") {
    profileLoads++;
    Object.assign(fixture, { profileLoads });
    return { password: null, options: { domain: "", display: "window", fit: true } };
  }
  if (command === "vnc_reserve") return { generation: 1 };
  if (command === "vnc_connect") {
    connections++;
    const viewport = document.querySelector(".vnc-surface")!.getBoundingClientRect();
    Object.assign(fixture, {
      connections,
      viewportAtConnect: { width: viewport.width, height: viewport.height },
    });
    return;
  }
  if (command === "vnc_read") return fixture.read();
  if (command === "vnc_write") {
    fixture.write((args as { data: string }).data);
    return;
  }
  if (command === "vnc_close") {
    fixture.close();
    return;
  }
  throw new Error(`Unexpected IPC ${command}`);
});
document.getElementById("root")!.style.cssText = "height:100vh;display:flex";
const root = createRoot(document.getElementById("root")!);
function setDesktopActive(active: boolean, visible = active) {
  root.render(
    <>
      <ToastHost />
      <VncDesktopPage
        sessionId="72ae5149-24fc-4d6e-9dd8-7e53c91d76d7"
        target={{ host: "127.0.0.1", port: 5900, ...(saved ? { hostId: "saved-vnc" } : {}) }}
        active={active}
        visible={visible}
      />
    </>,
  );
}
Object.assign(fixture, { setDesktopActive, profileLoads, connections });
void i18n.changeLanguage(query.get("language") ?? "en-US").then(() => {
  // A visible inactive pane exposes the saved login without auto-connecting or using credentials.
  setDesktopActive(!saved, true);
});
