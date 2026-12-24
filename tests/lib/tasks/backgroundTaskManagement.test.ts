import { afterEach, expect, it, vi } from "vitest";
import {
  registerBackgroundTaskSource,
  runBackgroundTaskAction,
  useBackgroundTasks,
} from "@/lib/tasks/registry";
import { backgroundTasksBlockSuspension, runBackgroundTask } from "@/lib/tasks/background";
import type { BackgroundTask } from "@/lib/tasks/model";

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));
const task = (id: string): BackgroundTask => ({
  id,
  title: id,
  updatedAt: 0,
  status: "running",
  execution: "native",
});
const current = (id: string) => useBackgroundTasks.getState().items.find((item) => item.id === id)!;

it("keeps permanent deletion across late source snapshots and fences replacement registrations", async () => {
  let changed!: () => void;
  let tasks = [task("one")];
  const source = {
    id: "managed-delete",
    snapshot: () => tasks,
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => {};
    },
  };
  const stop = registerBackgroundTaskSource(source);
  stops.push(stop);
  const original = current("one");
  expect(() => runBackgroundTaskAction(original, "delete")).toThrow("actionUnavailable");
  await runBackgroundTaskAction(original, "forceRemove");
  expect(current("one").dismissed).toBe(true);
  expect(() => runBackgroundTaskAction(original, "delete")).toThrow("changed");
  await runBackgroundTaskAction(current("one"), "delete");
  expect(current("one")).toBeUndefined();
  changed();
  expect(current("one")).toBeUndefined();
  tasks = [];
  changed();
  tasks = [task("one")];
  changed();
  expect(current("one")).toBeUndefined();
  stop();
  stops.push(registerBackgroundTaskSource(source));
  expect(current("one").dismissed).toBeUndefined();
});

it("does not expose or execute hidden source actions", () => {
  const run = vi.fn();
  stops.push(
    registerBackgroundTaskSource({
      id: "hidden-management",
      subscribe: () => () => {},
      snapshot: () => [
        { ...task("hidden"), visible: false, actions: [{ id: "forceRemove", label: "", run }] },
      ],
    }),
  );
  expect(current("hidden").actions).toEqual([]);
  expect(() => runBackgroundTaskAction(current("hidden"), "forceRemove")).toThrow("changed");
  expect(run).not.toHaveBeenCalled();
});

it("does not remove a successor when cancellation finishes after source replacement", async () => {
  let finish!: () => void;
  const stop = registerBackgroundTaskSource({
    id: "cancel-replaced",
    subscribe: () => () => {},
    snapshot: () => [
      {
        ...task("replacement"),
        actions: [
          {
            id: "cancel",
            label: "",
            run: () =>
              new Promise<void>((resolve) => {
                finish = resolve;
              }),
          },
        ],
      },
    ],
  });
  stops.push(stop);
  const pending = runBackgroundTaskAction(current("replacement"), "forceRemove");
  stop();
  stops.push(
    registerBackgroundTaskSource({
      id: "cancel-replaced",
      subscribe: () => () => {},
      snapshot: () => [task("replacement")],
    }),
  );
  finish();
  await expect(pending).rejects.toThrow("changed");
  expect(current("replacement").dismissed).toBeUndefined();
});

it("keeps permanently hidden cooperative work alive until cancellation settles", async () => {
  let finish!: () => void;
  const pending = runBackgroundTask(
    { title: "Still flushing" },
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const entry = useBackgroundTasks
    .getState()
    .items.find((item) => item.title === "Still flushing")!;
  await runBackgroundTaskAction(entry, "forceRemove");
  await runBackgroundTaskAction(current(entry.id), "delete");
  expect(current(entry.id).visible).toBe(false);
  expect(current(entry.id).actions).toEqual([]);
  expect(backgroundTasksBlockSuspension()).toBe(true);
  finish();
  await pending;
  expect(current(entry.id)).toBeUndefined();
  expect(backgroundTasksBlockSuspension()).toBe(false);
});
