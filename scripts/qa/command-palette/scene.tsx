// The browser runner resolves this from main.tsx so the production cascade stays shared.
import "virtual:production-styles";
import "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { ConnectionClientsView } from "@/features/settings/components/ConnectionClientsView";
import { TourHost } from "@/features/tour/TourHost";
import { WelcomePage } from "@/features/welcome/WelcomePage";
import type { ClientAction, ExternalMethod } from "@/lib/api/connections/clients";
import { useBackgroundGuard } from "@/lib/session/workspace/viewState";
import { useQuickAccess } from "@/store/quickAccess";
import { useWorkspace } from "@/store/workspace";
import { useNavigation } from "@/store/workspace/navigation";
import { usePlugins } from "@/store/plugins";
import { useSearchRoots } from "@/store/files/searchRoots";
import { setLanguage } from "@/i18n/i18n";

const params = new URLSearchParams(location.search);
const keyboard = params.has("keyboard");
const guide = params.has("guide");
if (keyboard) {
  usePlugins.setState({
    items: [
      {
        id: "keyboard-fixture",
        name: "Keyboard fixture",
        version: "1.0.0",
        fingerprint: "fixture",
        apiVersion: 1,
        description: null,
        error: null,
        path: "/keyboard-fixture",
        runtime: "frontend",
        status: "running",
        permissions: [],
        views: [],
        commands: Array.from({ length: 205 }, (_, index) => ({
          id: `command-${index}`,
          title: `Command ${index}`,
        })),
      },
    ],
  });
  useWorkspace.setState({
    tabs: Array.from({ length: 205 }, (_, index) => ({
      id: `fixture-${index}`,
      kind: "welcome",
      title: `Fixture ${index}`,
    })),
  });
  if (params.get("roots") !== "none")
    useSearchRoots.getState().publish("keyboard", [
      { id: "first", path: "C:/palette-first", sessionId: null },
      { id: "second", path: "C:/palette-second", sessionId: null },
    ]);
}

const clientCalls: string[] = [];
if (guide) {
  await setLanguage(params.get("locale") === "zh-CN" ? "zh-CN" : "en-US");
  useWorkspace.getState().openPage("welcome");
  Object.assign(window, { clientCalls });
}

async function runClient(method: ExternalMethod, action: ClientAction) {
  clientCalls.push(`${method}:${action}`);
  await new Promise(requestAnimationFrame);
  return {
    client: { name: method, installed: false, selected: false, path: null, devices: [], rates: [] },
    source: "Fixture",
    manual: false,
    started: false,
  };
}

function GuidePage({ active }: { active: string | null }) {
  const section = useNavigation((state) => state.settingsSection);
  if (active !== "page:settings" || section !== "network") return <WelcomePage />;
  return (
    <div className="page settings" data-content-tab-id={active} style={{ marginBottom: 80 }}>
      <div className="settings__body">
        {/* Network preferences above the clients put even their title below the fold. */}
        <div style={{ height: "100vh" }} />
        <div
          id="settings-network-clients"
          className="settings-anchor"
          data-settings-group="connection-clients"
        >
          <ConnectionClientsView run={runClient} useBusyGuard={useBackgroundGuard} />
        </div>
      </div>
    </div>
  );
}

function Scene() {
  const active = useWorkspace((state) => state.activeId);
  return (
    <>
      <button
        onClick={async () => {
          if (keyboard) await setLanguage(params.get("locale") === "zh-CN" ? "zh-CN" : "en-US");
          useQuickAccess.getState().show(">");
        }}
      >
        Open command palette
      </button>
      <output aria-label="Active page">{active}</output>
      <CommandPalette />
      {guide && (
        <>
          <GuidePage active={active} />
          <TourHost />
        </>
      )}
    </>
  );
}

const root = document.getElementById("root")!;
if (params.has("guide")) root.classList.add("app");
createRoot(root).render(<Scene />);
