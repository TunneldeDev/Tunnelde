import "virtual:production-styles";
import i18n from "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import { VncDesktopPage } from "@/features/vnc/VncDesktopPage";
import { RfbFixture } from "./fixture";

const query = new URLSearchParams(window.location.search);
const fixture = new RfbFixture(query.get("auth") === "fail");
Object.assign(window, { fixture });
mockIPC(async (command, args) => {
  if (command === "vnc_reserve") return { generation: 1 };
  if (command === "vnc_connect") return;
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
function setDesktopActive(active: boolean) {
  root.render(
    <VncDesktopPage
      sessionId="72ae5149-24fc-4d6e-9dd8-7e53c91d76d7"
      target={{ host: "127.0.0.1", port: 5900 }}
      active={active}
      visible={active}
    />,
  );
}
Object.assign(fixture, { setDesktopActive });
void i18n.changeLanguage(query.get("language") ?? "en-US").then(() => setDesktopActive(true));
