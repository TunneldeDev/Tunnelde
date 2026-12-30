import "virtual:production-styles";
import "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { HostTree } from "@/components/layout/hosts/HostTree";
import { useHosts } from "@/store/hosts/hosts";
import type { Group, Host } from "@/lib/api/types";

useHosts.setState({
  loaded: true,
  groups: [
    { id: "alpha", name: "Alpha folder", parentId: null, sortOrder: 0 },
    { id: "child", name: "Nested folder", parentId: "alpha", sortOrder: 0 },
    { id: "beta", name: "Beta folder", parentId: null, sortOrder: 1 },
  ] as Group[],
  hosts: [
    { id: "one", name: "Alpha server", groupId: "alpha", host: "alpha.example" },
    { id: "two", name: "Nested server", groupId: "child", host: "nested.example" },
    { id: "three", name: "Beta server", groupId: "beta", host: "beta.example" },
  ].map(
    (host) =>
      ({
        ...host,
        protocol: "ssh",
        port: 22,
        username: "qa",
        authMethod: "password",
        tags: [],
        sortOrder: 0,
      }) as Host,
  ),
});

createRoot(document.getElementById("root")!).render(
  <div style={{ display: "flex", height: "100dvh", minWidth: 0 }}>
    <HostTree />
  </div>,
);
