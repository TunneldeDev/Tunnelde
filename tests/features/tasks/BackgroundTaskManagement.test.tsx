import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import i18n from "@/i18n/i18n";
import { DockedBackgroundTasks } from "@/features/tasks/BackgroundTasks";
import { registerBackgroundTaskSource, useBackgroundTasks } from "@/lib/tasks/registry";
import type { BackgroundTask } from "@/lib/tasks/model";
let stop: (() => void) | undefined;
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});
afterEach(() => {
  cleanup();
  stop?.();
});
const task = (id: string): BackgroundTask => ({
  id,
  title: id,
  updatedAt: 0,
  status: "running",
  execution: "native",
});
const selectAll = () => {
  fireEvent.click(screen.getByRole("button", { name: "Manage tasks" }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Select tasks" }));
  fireEvent.click(screen.getByRole("button", { name: "Select all" }));
};
it("limits select-all to visible tasks and offers both operations for mixed selections", async () => {
  stop = registerBackgroundTaskSource({
    id: "selection",
    subscribe: () => () => {},
    snapshot: () => [
      task("Active"),
      { ...task("Removed"), dismissed: true },
      { ...task("Hidden"), visible: false },
    ],
  });
  render(<DockedBackgroundTasks />);
  selectAll();
  expect(screen.getByText("2 selected")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Force remove selected" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Permanently delete selected" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Permanently delete selected" }));
  await screen.findByRole("dialog");
  expect(useBackgroundTasks.getState().items.some((item) => item.id === "Removed")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Permanently delete" }));
  await waitFor(() =>
    expect(useBackgroundTasks.getState().items.some((item) => item.id === "Removed")).toBe(false),
  );
  expect(
    useBackgroundTasks.getState().items.find((item) => item.id === "Active")?.dismissed,
  ).toBeUndefined();
  expect(useBackgroundTasks.getState().items.find((item) => item.id === "Hidden")?.visible).toBe(
    false,
  );
});
it("reacquires progress snapshots during a batch and continues after a failed removal", async () => {
  let changed!: () => void;
  const calls: string[] = [];
  const tasks = ["First", "Failed", "Last"].map((id) => ({
    ...task(id),
    actions: [
      {
        id: "cancel",
        label: "",
        run: () => {
          calls.push(id);
          changed();
          if (id === "Failed") throw Error("cancel failed");
        },
      },
    ],
  }));
  stop = registerBackgroundTaskSource({
    id: "batch-refresh",
    snapshot: () => tasks,
    subscribe: (listener) => {
      changed = listener;
      return () => {};
    },
  });
  render(<DockedBackgroundTasks />);
  selectAll();
  fireEvent.click(screen.getByRole("button", { name: "Force remove selected" }));
  await screen.findByRole("dialog");
  expect(calls).toEqual([]);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Force remove" }));
  });
  await waitFor(() => expect(calls).toEqual(["First", "Failed", "Last"]));
  expect(useBackgroundTasks.getState().items.find((item) => item.id === "Last")?.dismissed).toBe(
    true,
  );
});
