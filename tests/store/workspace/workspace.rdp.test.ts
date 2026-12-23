import { beforeEach, describe, expect, it, vi } from "vitest";
import { rdpApi } from "@/lib/api/rdp";
import { workspaceRecords } from "@/store/workspace";
import { host, state } from "./workspace.testSupport";
import { retainRemoteDesktopTarget } from "@/store/workspace/remoteDesktop";

vi.mock("@/lib/api/rdp", () => ({ rdpApi: { close: vi.fn().mockResolvedValue(undefined) } }));
beforeEach(() => vi.mocked(rdpApi.close).mockResolvedValue(undefined));

describe("RDP workspace ownership", () => {
  const desktop = { ...host("a", "Saved RDP"), protocol: "rdp" as const, port: 3389 };
  const target = {
    hostId: desktop.id,
    host: desktop.host,
    port: desktop.port,
    username: desktop.username,
  };

  it("replaces only the matching preview in its original slot", () => {
    state().openHost(desktop);
    state().openPage("welcome");
    state().openRemoteDesktop(target);
    expect(state().panes[0]?.tabIds).toEqual([state().activeId, "page:welcome"]);
    expect(state().tabs.find((tab) => tab.id === state().activeId)).toMatchObject({
      kind: "rdp",
      rdp: target,
    });
  });

  it("preserves retained details and unrelated previews, including for a one-time connection", () => {
    state().openHost(desktop);
    state().keepTab("host:a");
    state().openHost({ ...desktop, id: "b" });
    state().openRemoteDesktop(target);
    state().openRemoteDesktop({ host: target.host, port: target.port });
    expect(state().tabs).toMatchObject([
      { id: "host:a", preview: false },
      { id: "host:b", preview: true },
      { kind: "rdp", hostId: desktop.id },
      { kind: "rdp", hostId: null },
    ]);
  });

  it("restores endpoint metadata with optional username and excludes credential payloads", () => {
    state().openRemoteDesktop({ host: "rdp.test", port: 3389 });
    const tab = state().tabs[0]!;
    retainRemoteDesktopTarget(tab.id.slice(4), { host: "new.test", port: 3390 });
    expect(state().tabs[0]?.title).toBe("new.test:3390");
    const updated = state().tabs[0]!;
    updated.rdp = { ...updated.rdp!, password: "secret" } as typeof updated.rdp;
    const records = workspaceRecords();
    expect(JSON.stringify(records)).not.toContain("secret");
    state().hydrate(records);
    expect(state().tabs[0]?.rdp).toEqual({ host: "new.test", port: 3390, username: undefined });
  });

  it("releases native sessions for close and close others while preserving a moved tab", async () => {
    state().openRemoteDesktop({ host: "first.test", port: 3389 });
    const first = state().tabs[0]!.id;
    state().openRemoteDesktop({ host: "second.test", port: 3389 });
    const second = state().tabs[1]!.id;
    state().closeOthers(second);
    await vi.waitFor(() => expect(rdpApi.close).toHaveBeenCalledWith(first.slice(4)), {
      timeout: 10_000,
    });
    state().splitTab(second, "row", "after", "pane-1");
    expect(rdpApi.close).toHaveBeenCalledTimes(1);
    state().close(second);
    await vi.waitFor(() => expect(rdpApi.close).toHaveBeenCalledWith(second.slice(4)));
    expect(state().tabs.some((tab) => tab.kind === "rdp")).toBe(false);
  });
});
