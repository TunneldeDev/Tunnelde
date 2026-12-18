import { expect, it } from "vitest";

import { useNavigation } from "@/store/workspace/navigation";
import { record, state } from "./workspace.testSupport";

it("opens output below the workspace and restores its moved layout without creating duplicates", () => {
  state().openPage("welcome");
  useNavigation.getState().showOutput();
  expect(state().layout).toMatchObject({ kind: "split", direction: "column", ratio: 0.68 });
  const output = state().panes.find((pane) => pane.tabIds.includes("sidebar:output"))!;
  state().toggleDockedSidebar("output");
  expect(state().tabs.find((tab) => tab.id === "sidebar:output")?.hidden).toBe(true);
  useNavigation.getState().showOutput();
  expect(state().tabs.filter((tab) => tab.id === "sidebar:output")).toHaveLength(1);
  expect(state().panes.find((pane) => pane.id === output.id)?.activeId).toBe("sidebar:output");
  expect(state().tabs.find((tab) => tab.id === "sidebar:output")?.hidden).toBe(false);
  expect(state().layout).toMatchObject({ kind: "split", direction: "column", ratio: 0.68 });
});

it("migrates old updates tabs into a single settings tab while preserving pane placement", () => {
  const metadata = JSON.stringify({
    version: 1,
    layout: { kind: "pane", paneId: "right" },
    panes: [{ id: "right", tabIds: ["page:updates", "page:settings"], activeId: "page:updates" }],
    activePaneId: "right",
  });
  state().hydrate([
    { ...record("page:updates", "updates"), state: metadata },
    record("page:settings", "settings"),
  ]);
  expect(state().tabs.map((tab) => tab.id)).toEqual(["page:settings"]);
  expect(state().panes[0]!.tabIds).toEqual(["page:settings"]);
  expect(state().panes[0]!.activeId).toBe("page:settings");
  expect(state().activePaneId).toBe("right");
  state().openPage("updates", { preview: false });
  expect(state().tabs).toHaveLength(1);
  expect(useNavigation.getState().settingsSection).toBe("updates");
});
