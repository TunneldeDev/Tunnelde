import { beforeEach, describe, expect, it } from "vitest";
import { workspaceRecords } from "@/store/workspace";
import { retainVncTarget } from "@/store/workspace/vnc";
import { useHosts } from "@/store/hosts/hosts";
import type { Host } from "@/lib/api/types";
import { host as createHost, state } from "./workspace.testSupport";

beforeEach(() => useHosts.setState({ hosts: [] }));

describe("VNC workspace persistence", () => {
  const saved = { host: "saved.example", port: 5900, hostId: "saved-vnc", username: "alex" };
  const identity = { ...saved, protocol: "vnc" as const };
  const host: Host = { ...createHost(saved.hostId, "Saved VNC"), ...saved, protocol: "vnc" };

  it.each([
    { edit: {}, matches: true },
    { edit: { host: "edited.example" }, matches: false },
    { edit: { port: 5901 }, matches: false },
    { edit: { username: "edited-login" }, matches: false },
    { edit: { protocol: "rdp" }, matches: false },
    { edit: { source: { pluginId: "plugin", key: "host" } }, matches: false },
    { edit: null, matches: false },
  ])(
    "keeps a saved association only while its exact identity still matches %j",
    ({ edit, matches }) => {
      state().openVncDesktop(saved);
      const id = state().tabs[0]!.id;
      const hosts = edit ? [{ ...host, ...edit } as Host] : [];
      useHosts.setState({ hosts });
      retainVncTarget(id.slice(4), saved, identity);
      expect(state().tabs[0]?.hostId).toBe(matches ? saved.hostId : null);
      expect(state().tabs[0]?.vnc).toEqual(
        matches ? saved : { host: saved.host, port: saved.port },
      );
      expect(useHosts.getState().hosts).toBe(hosts);
    },
  );

  it("never binds a one-time tab or rebinds a detached tab to a matching saved host", () => {
    useHosts.setState({ hosts: [host] });
    state().openVncDesktop({ host: saved.host, port: saved.port });
    const once = state().tabs[0]!;
    retainVncTarget(once.id.slice(4), saved, identity);
    expect(state().tabs[0]?.hostId).toBeNull();
    expect(state().tabs[0]?.vnc?.hostId).toBeUndefined();
    state().openVncDesktop(saved);
    const id = state().tabs[1]!.id.slice(4);
    retainVncTarget(id, { host: "edited.example", port: 21783 }, identity);
    expect(state().tabs[1]?.hostId).toBeNull();
    retainVncTarget(id, saved, identity);
    expect(state().tabs[1]?.hostId).toBeNull();
    expect(state().tabs[1]?.vnc?.hostId).toBeUndefined();
  });

  it("projects only endpoint data and leaves absent or non-VNC tabs alone", () => {
    state().openVncDesktop(saved);
    const id = state().tabs[0]!.id;
    const endpoint = { host: "::1", port: 21783, password: "secret", realm: "private-realm" };
    retainVncTarget(id.slice(4), endpoint, null);
    expect(state().tabs[0]?.vnc).toEqual({ host: "::1", port: 21783 });
    expect(JSON.stringify(workspaceRecords())).not.toMatch(/secret|private-realm/);
    state().close(id);
    retainVncTarget(id.slice(4), endpoint, null);
    expect(state().tabs).toEqual([]);
    state().openRemoteDesktop({ host: "rdp.example", port: 3389 });
    const other = state().tabs[0]!;
    retainVncTarget(other.id.slice(4), endpoint, null);
    expect(state().tabs[0]).toBe(other);
  });

  it("restores only endpoint metadata and requires a fresh connection", () => {
    state().openVncDesktop({ host: "desktop.example", port: 5901, password: "secret" } as never);
    const tab = state().tabs.find((entry) => entry.kind === "vnc")!;
    expect(tab.vnc).toEqual({ host: "desktop.example", port: 5901 });
    const records = workspaceRecords();
    expect(JSON.stringify(records)).not.toContain("secret");
    state().hydrate(records);
    expect(state().tabs.find((entry) => entry.id === tab.id)?.vnc).toEqual(tab.vnc);
  });

  it("restores both desktop protocols from one workspace snapshot", () => {
    state().openVncDesktop({ host: "vnc.example", port: 5901 });
    state().openRemoteDesktop({ host: "rdp.example", port: 3390, username: "desktop-user" });
    const records = workspaceRecords();
    state().hydrate(records);
    expect(state().tabs.find((tab) => tab.kind === "vnc")?.vnc).toEqual({
      host: "vnc.example",
      port: 5901,
    });
    expect(state().tabs.find((tab) => tab.kind === "rdp")?.rdp).toEqual({
      host: "rdp.example",
      port: 3390,
      username: "desktop-user",
    });
  });

  it.each([
    { host: "user:password@host", port: 5900 },
    { host: "desktop.example", port: 0 },
    { host: "desktop.example", port: 5900.5 },
    { host: "desktop.example", port: "5900" },
  ])("rejects invalid restored endpoint metadata %j", (target) => {
    state().openVncDesktop({ host: "desktop.example", port: 5900 });
    const records = workspaceRecords();
    const tab = records.find((entry) => entry.kind === "vnc")!;
    const metadata = JSON.parse(records[0]!.state!);
    metadata.vncDesktops[tab.id] = target;
    records[0]!.state = JSON.stringify(metadata);
    state().hydrate(records);
    expect(state().tabs.some((entry) => entry.kind === "vnc")).toBe(false);
  });
});
