import { beforeEach, expect, it, vi } from "vitest";

import { trackStatusActivity, useStatusActivity } from "@/store/workspace/statusActivity";

beforeEach(() => {
  useStatusActivity.setState({ ready: false, activities: {} });
});

it("keeps an activity active until its request settles", async () => {
  let resolve!: (value: string) => void;
  const request = trackStatusActivity(
    "marketplace",
    () => new Promise<string>((done) => (resolve = done)),
  );

  await vi.waitFor(() =>
    expect(Object.values(useStatusActivity.getState().activities)).toEqual(["marketplace"]),
  );
  resolve("done");
  await expect(request).resolves.toBe("done");
  expect(useStatusActivity.getState().activities).toEqual({});
});

it("keeps concurrent requests visible until the last one settles", async () => {
  let finishFirst!: () => void;
  let finishSecond!: () => void;
  const first = trackStatusActivity(
    "plugins",
    () => new Promise<void>((done) => (finishFirst = done)),
  );
  const second = trackStatusActivity(
    "plugins",
    () => new Promise<void>((done) => (finishSecond = done)),
  );

  finishFirst();
  await first;
  expect(Object.values(useStatusActivity.getState().activities)).toEqual(["plugins"]);
  finishSecond();
  await second;
  expect(useStatusActivity.getState().activities).toEqual({});
});

it("clears the activity when a request rejects", async () => {
  await expect(
    trackStatusActivity("hosts", () => Promise.reject(new Error("failed"))),
  ).rejects.toThrow("failed");
  expect(useStatusActivity.getState().activities).toEqual({});
});
