import "virtual:production-styles";
import i18n from "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { ContextMenuHost } from "@/components/ui/overlay/ContextMenu";
import { WorkbenchPanel } from "@/components/layout/panels/WorkbenchPanel";
import { ForwardingHostPage } from "@/features/forwarding/ForwardingHostPage";
import { ForwardingPanel } from "@/features/forwarding/ForwardingPanel";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";
import { ForwardingReadScope } from "@/features/forwarding/data/readScope";
import { useHosts } from "@/store/hosts/hosts";
import type { Group, Host } from "@/lib/api/types";
import type { ForwardInfo } from "@/features/forwarding/model/contract";

const params = new URLSearchParams(location.search);
const sidebar = params.has("sidebar");
const menuHostName = params.get("menu-host");
const hosts = [
  { id: "bastion", name: "Bastion", host: "192.0.2.10", favorite: true },
  {
    id: "web",
    name: menuHostName ?? "Edge gateway",
    host: "edge.example",
    groupId: "alpha",
    color: "#2da56a",
  },
  { id: "assets", name: "Asset server", host: "192.0.2.12", groupId: "alpha" },
  { id: "data", name: "Database", host: "db.example", groupId: "child", username: "dbadmin" },
  { id: "staging", name: "Staging", host: "192.0.2.15", groupId: "beta" },
  { id: "lab", name: "Lab", host: "lab.example", groupId: "beta" },
  { id: "ssh", name: "Build server", host: "192.0.2.20" },
  {
    id: "long",
    name: "Long host name for a narrow sidebar",
    host: "internal-edge-node-01.example",
  },
].map(
  (entry, sortOrder) =>
    ({
      username: "ops",
      port: 22,
      protocol: "ssh",
      authMethod: "password",
      tags: ["qa"],
      sortOrder,
      ...entry,
    }) as Host,
);
const groups = [
  { id: "alpha", name: "Production", parentId: null },
  { id: "child", name: "Storage", parentId: "alpha" },
  { id: "beta", name: "Development", parentId: null },
] as Group[];
const rules = hosts.slice(0, 5).map(({ id }, i): ForwardInfo => ({
  id: "rule-" + id,
  name: "Route " + id,
  hostId: id,
  revision: "v1",
  active: i === 1,
  sessionId: i === 1 ? "live" : null,
  runtimeId: i === 1 ? "listener" : null,
  bindHost: "127.0.0.1",
  bindPort: 5000 + i,
  targetHost: "localhost",
  targetPort: 443,
  mode: "local",
}));
if (menuHostName) {
  rules.push({
    ...rules[1]!,
    id: "rule-web-stopped",
    active: false,
    sessionId: null,
    runtimeId: null,
    bindPort: 5501,
  });
}
useHosts.setState({ loaded: true, hosts: [{ ...hosts[0]!, id: "source", name: "Source host" }] });
useForwardingHosts.setState({
  loaded: true,
  load: async () => true,
  groups: sidebar ? groups : [],
  hosts: sidebar ? hosts : [{ id: "layout-host", name: "Production SSH forwarding host" } as Host],
});

function mount() {
  createRoot(document.getElementById("root")!).render(
    <div style={{ display: "flex", height: "100dvh", minWidth: 0 }}>
      {sidebar ? (
        <WorkbenchPanel view="forwarding" location="sidebar" visible>
          <ForwardingReadScope
            value={{
              hosts: [],
              hostsLoading: false,
              sessions: [{ id: "live", hostId: "web", purpose: "forwarding" }],
              rules: { entries: rules, busy: false, error: null },
              groups: { entries: [], busy: false, error: null },
            }}
          >
            <ForwardingPanel />
          </ForwardingReadScope>
        </WorkbenchPanel>
      ) : (
        <ForwardingHostPage hostId="layout-host" />
      )}
      <ContextMenuHost />
    </div>,
  );
}
const locale = params.get("locale") ?? (params.has("zh") ? "zh-CN" : null);
if (locale) void i18n.changeLanguage(locale).then(mount);
else mount();
