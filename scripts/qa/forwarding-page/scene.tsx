import "virtual:production-styles";
import "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { ForwardingHostPage } from "@/features/forwarding/ForwardingHostPage";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";
import type { Host } from "@/lib/api/types";

useForwardingHosts.setState({
  loaded: true,
  hosts: [{ id: "layout-host", name: "Production SSH forwarding host" } as Host],
});

createRoot(document.getElementById("root")!).render(
  <div style={{ display: "flex", height: "100dvh", minWidth: 0 }}>
    <ForwardingHostPage hostId="layout-host" tabId="forwarding-host:layout-host" />
  </div>,
);
