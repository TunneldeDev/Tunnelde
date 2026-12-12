import type { FileEntry, Group, Host, Settings } from "@/lib/api/types";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import type { DebugParameters } from "./contracts";
function id(index: number) {
  return `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
}
export function createFixture(input: DebugParameters, instant: number) {
  const text = new Map<string, string>();
  let state = input.seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const settings: Settings = {
    ...structuredClone(DEFAULT_SETTINGS),
    theme: input.theme,
    language: input.locale,
    autoCheckUpdates: false,
    restoreWorkspace: false,
    terminalRenderer: "dom",
    titleBarStyle: "system",
    disconnectOnPanelClose: false,
  };
  const count =
    input.preset === "empty"
      ? 0
      : input.preset === "boundary"
        ? Math.max(1000, input.count)
        : input.count;
  const groups: Group[] = Array.from({ length: input.preset === "empty" ? 0 : 4 }, (_, i) => ({
    id: `group-${i}`,
    name: ["生产环境 Production", "亚洲区 / Asia", "开发环境", "归档 Archive"][i]!,
    parentId: i === 1 ? "group-0" : i === 3 ? "group-1" : null,
    sortOrder: i,
    createdAt: instant,
    updatedAt: instant,
  }));
  const hosts: Host[] = Array.from({ length: count }, (_, i) => ({
    id: id(i),
    name:
      input.preset === "boundary" && i % 3 === 0
        ? `边界主机-${i} · ${"长名称 Unicode 🚇 日本語 العربية ".repeat(6)}`
        : `Tunnel-${String(i + 1).padStart(3, "0")}`,
    host: `192.0.${Math.floor(random() * 254)}.${(i % 250) + 1}`,
    port: 22,
    username: i % 2 ? "developer" : "root",
    authMethod: "password",
    keyPath: null,
    groupId: `group-${i % 4}`,
    favorite: i < 3,
    color: null,
    tags: [i % 2 ? "dev" : "production", "synthetic"],
    note: "合成验收数据 / Synthetic acceptance data",
    sortOrder: i,
    lastUsedAt: instant,
    createdAt: instant,
    updatedAt: instant,
  }));
  const files: FileEntry[] = Array.from({ length: count }, (_, i) => {
    const name =
      i === 0
        ? "README.md"
        : input.preset === "boundary"
          ? `文件-${i}-${"长名称🚇".repeat(8)}.ts`
          : i % 5 === 0
            ? `directory-${i}`
            : `source-${i}.ts`;
    return {
      name,
      path: `/debug/${name}`,
      isDir: i > 0 && i % 5 === 0,
      size: i * 2048,
      modified: instant / 1000,
      permissions: 420,
      isHidden: false,
    };
  });
  const forwards: Record<string, unknown>[] = hosts.slice(0, 12).map((host, i) => ({
    id: `forward-${i}`,
    hostId: host.id,
    name: input.preset === "boundary" ? "长名称转发 🚇 ".repeat(10) : `Web service ${i}`,
    mode: i % 2 ? "remote" : "local",
    bindHost: "127.0.0.1",
    bindPort: 8000 + i,
    targetHost: "localhost",
    targetPort: 80 + i,
    groupId: null,
    revision: "fixture-1",
    active: i % 2 === 0,
    sessionId: i % 2 === 0 ? "debug-session" : null,
  }));
  const forwardGroups: Record<string, unknown>[] = hosts.slice(0, 4).map((host, i) => ({
    id: `forward-group-${i}`,
    hostId: host.id,
    name: `Forward group ${i}`,
    revision: "fixture-1",
  }));
  const proxies: Record<string, unknown>[] = hosts.slice(0, 4).map((host, i) => ({
    id: `proxy-${i}`,
    hostId: host.id,
    name: `SOCKS5 ${i}`,
    listenHost: "127.0.0.1",
    listenPort: 7898 + i,
    socksEnabled: i % 2 === 0,
    httpPort: 7899 + i,
    httpEnabled: false,
    mixedPort: 7890 + i,
    mixedEnabled: true,
    authMode: "none",
    authUsername: "",
    missPolicy: "remote",
    autoStart: false,
    autoRetry: false,
    revision: "fixture-1",
  }));
  const routes: Record<string, unknown>[] = proxies.map((group, i) => ({
    id: `route-${i}`,
    groupId: group.id,
    name: `Route ${i}`,
    mode: "group",
    matchHost: "*.example.test",
    matchPort: null,
    targetHost: "localhost",
    targetPort: 80,
    revision: "fixture-1",
  }));
  text.set(
    "/debug/README.md",
    "# Tunnelde 场景验收\n\n这是生产编辑器中的合成文档。\n\n```ts\nexport const tunnel = '🚇';\n```\n",
  );
  return { hosts, groups, settings, files, forwards, forwardGroups, proxies, routes, text };
}
