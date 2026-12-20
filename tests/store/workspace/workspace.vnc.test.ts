import { describe, expect, it } from "vitest";
import { workspaceRecords } from "@/store/workspace";
import { state } from "./workspace.testSupport";

describe("VNC workspace persistence", () => {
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
