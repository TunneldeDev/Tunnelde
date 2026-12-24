import { beforeEach, describe, expect, it, vi } from "vitest";
import { rdpApi } from "@/lib/api/rdp";
import { workspaceRecords } from "@/store/workspace";
import { host, state } from "./workspace.testSupport";
import { retainRemoteDesktopTarget } from "@/store/workspace/remoteDesktop";
import { returnFromRdpWindow, returnToHost } from "@/features/rdp/returnToHost";
import { useHosts } from "@/store/hosts/hosts";

vi.mock("@/lib/api/rdp", () => ({
  rdpApi: { session: vi.fn(), close: vi.fn().mockResolvedValue(undefined) },
}));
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

  it("restores saved desktops as a single host preview without connecting", () => {
    state().openRemoteDesktop(target);
    state().openRemoteDesktop(target);
    state().hydrate(workspaceRecords());
    expect(state().activeId).toBe("host:a");
    expect(state().tabs).toMatchObject([{ id: "host:a", kind: "host", preview: true }]);
    expect(state().tabs[0]?.rdp).toBeUndefined();
  });

  it("restores retained details in their own pane when a saved desktop precedes them", () => {
    state().openPage("welcome");
    state().openRemoteDesktop(target);
    state().openHost(desktop);
    state().togglePin("host:a");
    state().splitTab("host:a", "row", "after", "pane-1");
    const pane = state().panes.find((item) => item.tabIds.includes("host:a"))!;
    state().hydrate(workspaceRecords());
    expect(state().panes.find((item) => item.tabIds.includes("host:a"))?.id).toBe(pane.id);
    expect(state().tabs.find((tab) => tab.id === "host:a")?.pinned).toBe(true);
    expect(state().tabs.some((tab) => tab.kind === "rdp")).toBe(false);
  });

  it("returns only the disconnected generation to the original slot and releases it once", async () => {
    useHosts.setState({ hosts: [desktop] });
    state().openHost(desktop);
    state().openPage("welcome");
    state().openRemoteDesktop(target);
    const id = state().activeId!;
    const snapshot = {
      sessionId: id.slice(4),
      generation: 4,
      revision: 2,
      inputEpoch: 0,
      status: "disconnected" as const,
      certificate: null,
      error: null,
    };
    vi.mocked(rdpApi.session).mockResolvedValue(snapshot);
    await expect(returnFromRdpWindow(id, { generation: 3, revision: 2 })).rejects.toThrow(
      "staleOwner",
    );
    expect(state().activeId).toBe(id);
    await returnFromRdpWindow(id, snapshot);
    expect(state().panes[0]?.tabIds).toEqual(["host:a", "page:welcome"]);
    expect(state().activeId).toBe("host:a");
    expect(state().tabs.find((t) => t.id === "host:a")).toMatchObject({
      preview: true,
      title: desktop.name,
    });
    await vi.waitFor(() => expect(rdpApi.close).toHaveBeenCalledExactlyOnceWith(id.slice(4)));
  });

  it("reuses pinned host details without consuming an unrelated preview", () => {
    useHosts.setState({ hosts: [desktop] });
    state().openHost(desktop);
    state().togglePin("host:a");
    state().openHost(host("b", "Other"));
    state().openRemoteDesktop(target);
    returnToHost(state().activeId!);
    expect(state().activeId).toBe("host:a");
    expect(state().tabs).toMatchObject([
      { id: "host:a", pinned: true },
      { id: "host:b", preview: true },
    ]);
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
