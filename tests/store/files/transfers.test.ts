import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { api } from "@/lib/api/ipc";
import { transferApi } from "@/lib/api/transfers";
import * as ipc from "@/lib/api/ipc";
import { useTransfers } from "@/store/files/transfers";
import { transferProgress } from "@/lib/files/transferProgress";
import type { TransferEvent } from "@/lib/api/types";

const running: TransferEvent = {
  id: "transfer",
  direction: "transfer",
  name: "file.txt",
  transferred: 0,
  total: 100,
  status: "running",
  error: null,
};

beforeEach(() => useTransfers.setState({ items: [] }));

describe("transfer cancellation", () => {
  it.each([
    "sftp.moveSourceRetained",
    "sftp.directoryMoveSourceChanged",
    "sftp.namedStreamsMoveUnavailable",
    "sftp.backupPreserved",
    "sftp.moveRecoverySourcePresent",
    "sftp.moveRecoveryUnverified",
  ])("does not restart a task requiring file review: %s", (error) => {
    const resume = vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
    useTransfers.setState({
      items: [{ ...running, status: "failed", error, durable: true, updatedAt: 1 }],
    });
    useTransfers.getState().resume(running.id);
    expect(resume).not.toHaveBeenCalled();
    expect(useTransfers.getState().items[0]?.error).toBe(error);
  });
  it("waits for the backend result and retains cancellation during progress updates", () => {
    vi.spyOn(api, "transferCancel").mockResolvedValue(undefined);
    const store = useTransfers.getState();
    store.apply(running);
    store.cancel(running.id);
    store.cancel(running.id);
    expect(api.transferCancel).toHaveBeenCalledTimes(1);
    expect(useTransfers.getState().items[0]).toMatchObject({ status: "running", cancelling: true });
    store.apply({ ...running, transferred: 50 });
    expect(useTransfers.getState().items[0]?.cancelling).toBe(true);
    store.apply({ ...running, status: "cancelled", transferred: 50 });
    expect(useTransfers.getState().items[0]).toMatchObject({ status: "cancelled" });
    store.apply({ ...running, transferred: 20 });
    expect(useTransfers.getState().items[0]?.status).toBe("cancelled");
  });

  it("allows retry when the cancellation request fails", async () => {
    vi.spyOn(api, "transferCancel").mockRejectedValue(new Error("Could not cancel"));
    useTransfers.getState().apply(running);
    await act(async () => useTransfers.getState().cancel(running.id));
    expect(useTransfers.getState().items[0]).toMatchObject({
      status: "running",
      cancelling: false,
    });
  });
});

describe("durable transfer controls", () => {
  it("keeps clipboard snapshots non-resumable across newer progress and failure events", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    const pause = vi.spyOn(transferApi, "pause").mockResolvedValue(undefined);
    const resume = vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
    useTransfers.getState().apply({ ...running, transferred: 25 });
    vi.spyOn(transferApi, "list").mockResolvedValue([
      { ...running, clipboardUpload: true, updatedAt: 1, fromHostId: null, toHostId: "host" },
    ]);
    await useTransfers.getState().hydrate();
    expect(useTransfers.getState().items[0]).toMatchObject({
      durable: true,
      clipboardUpload: true,
      transferred: 25,
    });
    await useTransfers.getState().pause(running.id);
    useTransfers.getState().apply({ ...running, status: "failed" });
    await useTransfers.getState().resume(running.id);
    expect(pause).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });

  it("retains plugin ownership across events and snapshots and refuses user resume or pause", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    const pause = vi.spyOn(transferApi, "pause").mockResolvedValue(undefined);
    const resume = vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
    useTransfers.getState().apply({ ...running, pluginId: "uploader" });
    useTransfers.getState().apply({ ...running, transferred: 25 });
    vi.spyOn(transferApi, "list").mockResolvedValue([
      { ...running, pluginId: "uploader", updatedAt: 1, fromHostId: null, toHostId: "host" },
    ]);
    await useTransfers.getState().hydrate();
    expect(useTransfers.getState().items[0]).toMatchObject({
      durable: true,
      pluginId: "uploader",
      transferred: 25,
    });
    useTransfers.getState().pause(running.id);
    useTransfers.setState((state) => ({
      items: state.items.map((item) => ({ ...item, status: "failed" })),
    }));
    useTransfers.getState().resume(running.id);
    expect(pause).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });
  it("retains a task limit while resuming instead of silently removing it", () => {
    vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
    useTransfers.setState({
      items: [{ ...running, status: "paused", durable: true, updatedAt: 1, speedLimitKib: 128 }],
    });
    useTransfers.getState().resume(running.id);
    expect(useTransfers.getState().items[0]).toMatchObject({
      status: "running",
      speedLimitKib: 128,
    });
  });

  it("hydrates the saved task ceiling after a frontend restart", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    vi.spyOn(transferApi, "list").mockResolvedValue([
      {
        ...running,
        status: "paused",
        updatedAt: 2,
        fromHostId: null,
        toHostId: "host",
        speedLimitKib: 128,
      },
    ]);
    await useTransfers.getState().hydrate();
    expect(useTransfers.getState().items[0]?.speedLimitKib).toBe(128);
  });

  it("does not let an older snapshot overwrite a newly changed task ceiling", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    let finish!: (rows: Awaited<ReturnType<typeof transferApi.list>>) => void;
    vi.spyOn(transferApi, "list").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    vi.spyOn(transferApi, "setSpeedLimit").mockResolvedValue(undefined);
    useTransfers.setState({
      items: [{ ...running, durable: true, updatedAt: 1, speedLimitKib: 128 }],
    });
    const hydration = useTransfers.getState().hydrate();
    await useTransfers.getState().setSpeedLimit(running.id, 256);
    finish([{ ...running, updatedAt: 2, fromHostId: null, toHostId: "host", speedLimitKib: 128 }]);
    await hydration;
    expect(useTransfers.getState().items[0]?.speedLimitKib).toBe(256);
  });

  it("accepts an explicitly cleared ceiling from a fresh native snapshot", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    useTransfers.setState({
      items: [{ ...running, durable: true, updatedAt: 1, speedLimitKib: 128 }],
    });
    vi.spyOn(transferApi, "list").mockResolvedValue([
      { ...running, updatedAt: 2, fromHostId: null, toHostId: "host", speedLimitKib: 0 },
    ]);
    await useTransfers.getState().hydrate();
    expect(useTransfers.getState().items[0]?.speedLimitKib).toBe(0);
  });
  it("does not resume cancelled transfers after their temporary data was discarded", () => {
    const resume = vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
    useTransfers.setState({
      items: [{ ...running, status: "cancelled", durable: true, updatedAt: 1 }],
    });
    useTransfers.getState().resume(running.id);
    expect(resume).not.toHaveBeenCalled();
    expect(useTransfers.getState().items[0]?.status).toBe("cancelled");
  });

  it("prevents duplicate pause requests and keeps pending pause through progress events", async () => {
    vi.spyOn(transferApi, "pause").mockResolvedValue(undefined);
    useTransfers.setState({ items: [{ ...running, durable: true, updatedAt: 1 }] });
    const store = useTransfers.getState();
    store.pause(running.id);
    store.pause(running.id);
    store.apply({ ...running, transferred: 25 });
    expect(useTransfers.getState().items[0]?.pausing).toBe(true);
    expect(transferApi.pause).toHaveBeenCalledTimes(1);
    store.apply({ ...running, status: "paused", transferred: 25 });
    expect(useTransfers.getState().items[0]?.pausing).toBeUndefined();
  });

  it("keeps the row until cleanup completes and prevents resume during cleanup", async () => {
    let finish!: () => void;
    vi.spyOn(transferApi, "clear").mockImplementation(
      () =>
        new Promise<null>((resolve) => {
          finish = () => resolve(null);
        }),
    );
    const resume = vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
    useTransfers.setState({
      items: [{ ...running, status: "cancelled", durable: true, updatedAt: 1 }],
    });
    const store = useTransfers.getState();
    store.clear(running.id);
    store.clear(running.id);
    store.resume(running.id);
    expect(useTransfers.getState().items[0]?.clearing).toBe(true);
    expect(transferApi.clear).toHaveBeenCalledTimes(1);
    expect(resume).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(useTransfers.getState().items).toHaveLength(0);
  });

  it("retains a failed cleanup so a disconnected host can be reconnected and retried", async () => {
    vi.spyOn(transferApi, "clear").mockRejectedValue(new Error("reconnectRequired"));
    useTransfers.setState({
      items: [{ ...running, status: "paused", durable: true, updatedAt: 1 }],
    });
    await act(async () => useTransfers.getState().clear(running.id));
    expect(useTransfers.getState().items[0]).toMatchObject({ status: "paused", clearing: false });
  });

  it("keeps deferred cleanup visible and prevents accidentally resuming discarded data", async () => {
    const pending = {
      ...running,
      status: "cleanupPending" as const,
      updatedAt: 2,
      fromHostId: null,
      toHostId: "host",
      error: "sftp.reconnectRequired",
    };
    vi.spyOn(transferApi, "clear").mockResolvedValue(pending);
    const resume = vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
    useTransfers.setState({
      items: [{ ...running, status: "failed", durable: true, updatedAt: 1 }],
    });
    await act(async () => useTransfers.getState().clear(running.id));
    expect(useTransfers.getState().items[0]).toMatchObject({
      status: "cleanupPending",
      clearing: false,
    });
    useTransfers.getState().resume(running.id);
    expect(resume).not.toHaveBeenCalled();
    vi.mocked(transferApi.clear).mockResolvedValue(null);
    await act(async () => useTransfers.getState().clear(running.id));
    expect(useTransfers.getState().items).toHaveLength(0);
  });

  it("keeps the latest cleanup visibility through stale snapshots, late events and restart", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    const pending = {
      ...running,
      status: "cleanupPending" as const,
      updatedAt: 1,
      fromHostId: null,
      toHostId: "offline",
      artifactRecovery: "/dest/.part",
      skippedLinks: ["/skipped"],
    };
    let finish!: (rows: Awaited<ReturnType<typeof transferApi.list>>) => void;
    const list = vi.spyOn(transferApi, "list").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const change = vi.spyOn(transferApi, "setCleanupDismissed").mockResolvedValue(undefined);
    const store = useTransfers.getState();
    store.apply(pending);
    const old = store.hydrate();
    const hiding = store.setCleanupDismissed(running.id, true);
    await expect(store.setCleanupDismissed(running.id, true)).rejects.toThrow("actionUnavailable");
    await hiding;
    expect(change).toHaveBeenCalledOnce();
    finish([pending]);
    await old;
    store.apply({ ...running, status: "cancelled" });
    store.apply({ ...running, status: "cleanupPending" });
    const dismissed = {
      status: "cleanupPending",
      cleanupDismissed: true,
      durable: true,
      artifactRecovery: pending.artifactRecovery,
      skippedLinks: pending.skippedLinks,
    };
    expect(useTransfers.getState().items[0]).toMatchObject(dismissed);
    useTransfers.setState({ items: [] });
    list.mockResolvedValue([{ ...pending, cleanupDismissed: true }]);
    await store.hydrate();
    expect(useTransfers.getState().items[0]).toMatchObject(dismissed);
    await store.setCleanupDismissed(running.id, false);
    expect(useTransfers.getState().items[0]?.cleanupDismissed).toBe(false);
  });

  it("cannot reinsert a discarded cleanup from an in-flight journal snapshot", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    const pending = {
      ...running,
      status: "cleanupPending" as const,
      updatedAt: 1,
      fromHostId: null,
      toHostId: null,
      cleanupDismissed: true,
    };
    useTransfers.setState({ items: [{ ...pending, durable: true }] });
    let finish!: (rows: Awaited<ReturnType<typeof transferApi.list>>) => void;
    vi.spyOn(transferApi, "list").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    vi.spyOn(transferApi, "clear").mockResolvedValue(null);
    const store = useTransfers.getState();
    const hydration = store.hydrate();
    await store.clear(pending.id);
    finish([pending]);
    await hydration;
    expect(useTransfers.getState().items).toEqual([]);
  });

  it("reconciles tasks removed by native background cleanup", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    vi.spyOn(transferApi, "list").mockResolvedValue([]);
    useTransfers.setState({
      items: [
        { ...running, status: "cleanupPending", durable: true, updatedAt: 1 },
        { ...running, id: "plugin", updatedAt: 1 },
      ],
    });
    await useTransfers.getState().hydrate();
    expect(useTransfers.getState().items.map((item) => item.id)).toEqual(["plugin"]);
  });

  it("fills endpoint identity from the journal without discarding newer progress", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    vi.spyOn(transferApi, "list").mockResolvedValue([
      {
        ...running,
        updatedAt: 1,
        fromSession: null,
        toSession: "old",
        fromHostId: null,
        toHostId: "host",
        toAddress: "user@original:22",
        fromPath: "C:\\source",
        toPath: "/destination",
      },
    ]);
    useTransfers.getState().apply({ ...running, transferred: 75 });
    await useTransfers.getState().hydrate();
    expect(useTransfers.getState().items[0]).toMatchObject({
      transferred: 75,
      fromSession: null,
      toSession: "old",
      toHostId: "host",
      toAddress: "user@original:22",
      fromPath: "C:\\source",
      toPath: "/destination",
    });
    useTransfers
      .getState()
      .apply({ ...running, status: "failed", error: "sftp.moveSourceRetained" });
    expect(useTransfers.getState().items[0]).toMatchObject({
      fromSession: null,
      toSession: "old",
      toHostId: "host",
      toAddress: "user@original:22",
    });
  });

  it("loads recovery paths even when the cancellation event is newer than the journal", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    const backupRecovery = { backup: "/remote/.backup", destination: "/remote/file" };
    vi.spyOn(transferApi, "list").mockResolvedValue([
      {
        ...running,
        status: "cleanupPending",
        updatedAt: 1,
        fromHostId: null,
        toHostId: "host",
        backupRecovery,
      },
    ]);
    useTransfers.setState({
      items: [{ ...running, durable: true, updatedAt: 1 }],
    });
    useTransfers.getState().apply({
      ...running,
      status: "cleanupPending",
      error: "sftp.backupRecoveryRequired",
    });
    await useTransfers.getState().hydrate();
    expect(useTransfers.getState().items[0]).toMatchObject({
      status: "cleanupPending",
      error: "sftp.backupRecoveryRequired",
      backupRecovery,
    });
  });

  it("ignores old snapshots that finish after a newer deletion snapshot", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    let finish!: (rows: Awaited<ReturnType<typeof transferApi.list>>) => void;
    const list = vi.spyOn(transferApi, "list").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    useTransfers.setState({ items: [{ ...running, durable: true, updatedAt: 1 }] });
    const older = useTransfers.getState().hydrate();
    list.mockResolvedValue([]);
    await useTransfers.getState().hydrate();
    finish([{ ...running, updatedAt: 1, fromHostId: null, toHostId: "host" }]);
    await older;
    expect(useTransfers.getState().items).toHaveLength(0);
  });

  it("retains staging inspection paths across newer events, hydration and cleanup retries", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    const artifactRecovery = "C:\\downloads\\.tunnelde-job.part";
    const row = {
      ...running,
      status: "cleanupPending" as const,
      updatedAt: 1,
      fromHostId: "remote",
      toHostId: null,
      artifactRecovery,
      error: "sftp.transferArtifactUnrecognized",
    };
    vi.spyOn(transferApi, "list").mockResolvedValue([row]);
    vi.spyOn(transferApi, "clear").mockResolvedValue(row);
    const resume = vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
    useTransfers.setState({ items: [{ ...running, durable: true, updatedAt: 1 }] });
    useTransfers.getState().apply({ ...running, status: "cleanupPending", error: row.error });
    await useTransfers.getState().hydrate();
    expect(useTransfers.getState().items[0]?.artifactRecovery).toBe(artifactRecovery);
    useTransfers.getState().apply({ ...running, status: "cleanupPending", error: row.error });
    expect(useTransfers.getState().items[0]?.artifactRecovery).toBe(artifactRecovery);
    useTransfers.getState().resume(running.id);
    expect(resume).not.toHaveBeenCalled();
    await useTransfers.getState().clear(running.id);
    expect(useTransfers.getState().items[0]).toMatchObject({ artifactRecovery, clearing: false });
  });

  it("resumes before progress arrives and never overwrites a fast completion", async () => {
    let finish!: () => void;
    vi.spyOn(transferApi, "resume").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    useTransfers.setState({
      items: [{ ...running, status: "paused", durable: true, updatedAt: 1 }],
    });
    useTransfers.getState().resume(running.id);
    expect(useTransfers.getState().items[0]?.status).toBe("running");
    useTransfers.getState().apply({ ...running, status: "done", transferred: 100 });
    await act(async () => finish());
    expect(useTransfers.getState().items[0]?.status).toBe("done");
  });
  it("retains paused jobs when many ordinary transfers finish", () => {
    useTransfers.setState({
      items: [{ ...running, status: "paused", durable: true, updatedAt: 1 }],
    });
    for (let n = 0; n < 12; n++)
      useTransfers.getState().apply({ ...running, id: `finished-${n}`, status: "done" });
    expect(
      useTransfers.getState().items.some((x) => x.id === running.id && x.status === "paused"),
    ).toBe(true);
    expect(useTransfers.getState().items).toHaveLength(7);
  });
});

it("keeps the original average across pause/resume while resetting the rolling window", async () => {
  let now = 1000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
  const store = useTransfers.getState();
  store.apply(running);
  now = 2000;
  store.apply({ ...running, transferred: 40 });
  store.apply({ ...running, transferred: 40, status: "paused" });
  now = 5000;
  await store.resume(running.id);
  now = 6000;
  store.apply({ ...running, transferred: 80 });
  const item = useTransfers.getState().items[0]!;
  expect(transferProgress(item, now)).toMatchObject({ speed: 40, averageSpeed: 16, averageEta: 2 });
  store.apply({ ...running, transferred: 100, status: "done" });
  expect(useTransfers.getState().items[0]?.rate?.startedAt).toBe(1000);
});
