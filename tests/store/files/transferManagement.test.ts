import { beforeEach, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { useTransfers } from "@/store/files/transfers";
import { transferApi } from "@/lib/api/transfers";
import * as ipc from "@/lib/api/ipc";
import type { TransferEvent } from "@/lib/api/types";
const event: TransferEvent = {
  id: "retired-transfer",
  direction: "transfer",
  name: "file",
  transferred: 0,
  total: 1,
  status: "running",
  error: null,
};
beforeEach(() => useTransfers.setState({ items: [] }));
it("permanently deletes removed transfers and ignores late progress and snapshots", async () => {
  vi.spyOn(ipc, "isTauri").mockReturnValue(true);
  const remove = vi.spyOn(transferApi, "removeTask").mockResolvedValue(undefined);
  useTransfers.setState({ items: [{ ...event, durable: true, updatedAt: 0 }] });
  await expect(useTransfers.getState().removeTask(event.id, true)).rejects.toThrow(
    "actionUnavailable",
  );
  await useTransfers.getState().removeTask(event.id, false);
  expect(useTransfers.getState().items[0]?.cleanupDismissed).toBe(true);
  await useTransfers.getState().removeTask(event.id, true);
  expect(remove.mock.calls).toEqual([
    [event.id, false],
    [event.id, true],
  ]);
  useTransfers.getState().apply(event);
  vi.spyOn(transferApi, "list").mockResolvedValue([
    { ...event, updatedAt: 1, fromHostId: null, toHostId: null },
  ]);
  await useTransfers.getState().hydrate();
  expect(useTransfers.getState().items).toEqual([]);
});
it("retains a task and permits retry after native removal fails", async () => {
  vi.spyOn(transferApi, "removeTask")
    .mockRejectedValueOnce(Error("journal unavailable"))
    .mockResolvedValue(undefined);
  const retry = { ...event, id: "retry-removal", durable: true, updatedAt: 0 };
  useTransfers.setState({ items: [retry] });
  await expect(useTransfers.getState().removeTask(retry.id, false)).rejects.toThrow(
    "journal unavailable",
  );
  expect(useTransfers.getState().items[0]).toMatchObject({
    changingVisibility: false,
    status: "running",
  });
  await useTransfers.getState().removeTask(retry.id, false);
  expect(useTransfers.getState().items[0]?.cleanupDismissed).toBe(true);
});
