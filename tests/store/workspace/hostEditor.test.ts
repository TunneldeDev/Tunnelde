import { expect, it } from "vitest";
import { host, state } from "./workspace.testSupport";
import { workspaceRecords } from "@/store/workspace";
import { useDialogs } from "@/store/ui/dialogs";
import {
  openHostEditor,
  finishHostEditor,
  markHostEditor,
  cancelHostEditor,
  unsavedHosts,
} from "@/store/workspace/hostEditor";
import { closeTab } from "@/lib/session/workspace/tabActions";
import { hostDetailAllowsMove } from "@/features/hosts/detail/registration";

it("keeps the same protected draft when selecting other hosts or re-entering edit", () => {
  const a = host("a", "Alpha");
  state().openHost(a);
  const id = openHostEditor(a, null, "route");
  markHostEditor(id, true, false);
  state().openHost(host("b", "Beta"));
  expect(state().tabs).toHaveLength(2);
  expect(hostDetailAllowsMove(a.id)).toBe(false);
  expect(unsavedHosts()).toContain("Alpha");
  openHostEditor(a);
  expect(state().activeId).toBe(id);
  expect(state().tabs[0]?.hostEdit).toMatchObject({ section: "route", dirty: true });
  finishHostEditor(id, { ...a, name: "Edited" });
  expect(state().tabs.map((t) => t.preview)).toEqual([false, true]);
  expect(state().tabs[0]?.title).toBe("Edited");
  expect(unsavedHosts()).toBe("");
});

it("keeps new hosts and copies out of persisted layout, saving in the original slot", () => {
  const id = openHostEditor(null, "g");
  state().openPage("welcome");
  expect(JSON.stringify(workspaceRecords())).not.toContain(id);
  expect(state().tabs[0]?.hostEdit?.groupId).toBe("g");
  finishHostEditor(id, host("a", "Saved"));
  expect(state().panes[0]?.tabIds).toEqual(["host:a", "page:welcome"]);
  expect(state().activeId).toBe("page:welcome");
  const temporary = openHostEditor();
  cancelHostEditor(temporary);
  expect(state().tabs.some((t) => t.id === temporary)).toBe(false);
});

it("protects dirty editors on cancel, close and close others without persisting their form", async () => {
  const id = openHostEditor(host("a", "A"));
  state().openPage("welcome");
  markHostEditor(id, true, false);
  for (const close of [
    () => cancelHostEditor(id),
    () => closeTab(state().tabs[0]!),
    () => state().closeOthers("page:welcome"),
  ]) {
    close();
    const dialog = useDialogs.getState().dialog;
    expect(dialog.kind).toBe("confirm");
    useDialogs.getState().close();
    expect(state().tabs[0]?.hostEdit?.dirty).toBe(true);
  }
  closeTab(state().tabs[0]!);
  const confirm = useDialogs.getState().dialog;
  if (confirm.kind === "confirm") await confirm.onConfirm();
  useDialogs.getState().close();
  expect(state().tabs.map((t) => t.id)).toEqual(["page:welcome"]);
});

it("replaces the saved preview when connecting and retains explicit pins", () => {
  for (const pinned of [false, true]) {
    const item = { ...host(pinned ? "p" : "r", "desktop"), protocol: "rdp" as const };
    const id = openHostEditor(item);
    if (pinned) state().togglePin(id);
    finishHostEditor(id, item, true);
    state().openRemoteDesktop({ hostId: item.id, host: item.host, port: 3389, username: "user" });
    expect(state().tabs.some((t) => t.id === id)).toBe(pinned);
  }
});
