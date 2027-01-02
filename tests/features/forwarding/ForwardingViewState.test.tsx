import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  api: { forwardingHostsSnapshot: vi.fn() },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/lib/api/ipc", () => ({ isTauri: () => true, api: mocks.api }));
import "@/i18n/i18n";
import { ForwardingPanel } from "@/features/forwarding/ForwardingPanel";
import { ForwardingSection } from "@/features/forwarding/ForwardingSection";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/state/viewState";
import { useHosts } from "@/store/hosts/hosts";
import { useSsh } from "@/store/session/ssh";
import { useNavigation } from "@/store/workspace/navigation";
import { useWorkspace } from "@/store/workspace";
import { useSettings } from "@/store/preferences/settings";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { habitStorage } from "@/lib/habits/storage";
import type { Host } from "@/lib/api/types";
const host = {
  id: "one",
  name: "Server one",
  host: "one.invalid",
  port: 22,
  username: "me",
} as Host;
const originalWorkspace = useWorkspace.getState();
beforeEach(() => {
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, uiProviders: {} } });
  useNavigation.setState({ forwardingTarget: null });
  useHosts.setState({ hosts: [host], loaded: true, loading: false });
  useForwardingHosts.setState({ hosts: [host], loaded: true, loading: false });
  habitStorage.removeItem("tunnelde.forwarding.sources");
  habitStorage.removeItem("tunnelde.forwarding.sourceMap");
  useSsh.setState({ sessions: [] });
  mocks.api.forwardingHostsSnapshot.mockReset().mockResolvedValue({ hosts: [host], groups: [] });
  mocks.invoke.mockReset().mockImplementation(async (command) => {
    if (command === "proxy_groups_list" || command === "proxy_runtime_list") return [];
    return [];
  });
});
afterEach(async () => {
  await act(async () => {});
  habitStorage.removeItem("tunnelde.forwarding.sources");
  habitStorage.removeItem("tunnelde.forwarding.sourceMap");
  useWorkspace.setState(originalWorkspace, true);
  useForwardingHosts.setState({ hosts: [], loaded: false, loading: false });
  cleanup();
});

it("opens a dedicated workspace tab without storing selection in the forwarding list panel", async () => {
  const source = createPanelViewState();
  const view = render(
    <PanelViewStateScope controller={source}>
      <ForwardingPanel />
    </PanelViewStateScope>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Server one" }));
  expect(useWorkspace.getState().tabs).toContainEqual(
    expect.objectContaining({ kind: "forwardingHost", forwardingHostId: host.id }),
  );
  expect(source.capture().fields["forwarding-selection"]).toBeUndefined();
  view.unmount();
});

it("restores a new group dialog's draft and discards it after explicit cancellation", async () => {
  const source = createPanelViewState();
  const view = render(
    <PanelViewStateScope controller={source}>
      <ForwardingSection host={host} />
    </PanelViewStateScope>,
  );
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "New forwarding group" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Group name" }), {
    target: { value: "Pending database tunnels" },
  });
  const capsule = source.capture();
  expect(JSON.stringify(capsule)).not.toContain("undefined");
  view.unmount();
  const destination = createPanelViewState(capsule);
  render(
    <PanelViewStateScope controller={destination}>
      <ForwardingSection host={host} />
    </PanelViewStateScope>,
  );
  await act(async () => {});
  expect(screen.getByRole("textbox", { name: "Group name" })).toHaveProperty(
    "value",
    "Pending database tunnels",
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "New forwarding group" }));
  expect(screen.getByRole("textbox", { name: "Group name" })).toHaveProperty("value", "");
});

it("does not restore another host's rule or group draft into the destination host", async () => {
  const source = createPanelViewState();
  const view = render(
    <PanelViewStateScope controller={source}>
      <ForwardingSection host={host} />
    </PanelViewStateScope>,
  );
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Add forward" }));
  fireEvent.change(screen.getAllByRole("textbox")[0]!, { target: { value: "one-only" } });
  const capsule = source.capture();
  view.unmount();
  render(
    <PanelViewStateScope controller={createPanelViewState(capsule)}>
      <ForwardingSection host={{ ...host, id: "two" }} />
    </PanelViewStateScope>,
  );
  await act(async () => {});
  expect(screen.queryByRole("form")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add forward" }));
  expect(screen.getAllByRole("textbox")[0]).toHaveProperty("value", "127.0.0.1");
});

it("rejects group work in flight rather than replaying its save in a destination", async () => {
  let finish!: () => void;
  const saved = new Promise<void>((resolve) => {
    finish = resolve;
  });
  mocks.invoke.mockImplementation((command) =>
    command === "forwarding_group_save" ? saved : Promise.resolve([]),
  );
  const state = createPanelViewState();
  render(
    <PanelViewStateScope controller={state}>
      <ForwardingSection host={host} />
    </PanelViewStateScope>,
  );
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "New forwarding group" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Group name" }), {
    target: { value: "Group" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(() => state.capture()).toThrow("panels.finishInteractionBeforeMoving");
  await expect(state.captureAsync()).rejects.toThrow("panels.finishInteractionBeforeMoving");
  await act(async () => {
    finish();
    await saved;
  });
  expect(() => state.capture()).not.toThrow();
  expect(
    mocks.invoke.mock.calls.filter(([command]) => command === "forwarding_group_save"),
  ).toHaveLength(1);
});

it("does not revive another host's new group dialog or its name", async () => {
  const source = createPanelViewState();
  const view = render(
    <PanelViewStateScope controller={source}>
      <ForwardingSection host={host} />
    </PanelViewStateScope>,
  );
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "New forwarding group" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Group name" }), {
    target: { value: "one-only group" },
  });
  const capsule = source.capture();
  view.unmount();
  render(
    <PanelViewStateScope controller={createPanelViewState(capsule)}>
      <ForwardingSection host={{ ...host, id: "two" }} />
    </PanelViewStateScope>,
  );
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "New forwarding group" }));
  expect(screen.getByRole("textbox", { name: "Group name" })).toHaveProperty("value", "");
});
