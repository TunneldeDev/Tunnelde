import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  api: {
    forwardingHostsSnapshot: vi.fn(),
    forwardingHostImport: vi.fn(),
  },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/lib/api/ipc", () => ({ isTauri: () => true, api: mocks.api }));

import "@/i18n/i18n";
import { ForwardingPanel } from "@/features/forwarding/ForwardingPanel";
import { forwardingGroupsStore } from "@/features/forwarding/data/groups";
import { forwardingStore } from "@/features/forwarding/data/store";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";
import { useHosts } from "@/store/hosts/hosts";
import { useNavigation } from "@/store/workspace/navigation";
import { useSsh } from "@/store/session/ssh";
import { useWorkspace } from "@/store/workspace";
import type { Host } from "@/lib/api/types";
import { habitStorage } from "@/lib/habits/storage";

const sourceHost = {
  id: "source",
  name: "Source host",
  host: "source.example",
  port: 22,
  username: "user",
  protocol: "ssh",
  authMethod: "password",
} as Host;

const forwardingHost = {
  id: "forwarding",
  name: "Forwarding host",
  host: "forwarding.example",
  port: 22,
  username: "forward",
  protocol: "ssh",
  authMethod: "password",
} as Host;

const originalWorkspace = useWorkspace.getState();

beforeEach(() => {
  habitStorage.removeItem("tunnelde.forwarding.sources");
  habitStorage.removeItem("tunnelde.forwarding.sourceMap");
  useNavigation.setState({ forwardingTarget: null });
  useHosts.setState({ hosts: [sourceHost], loaded: true, loading: false });
  useForwardingHosts.setState({ hosts: [], loaded: false, loading: false });
  useSsh.setState({ sessions: [] });
  forwardingStore.reset();
  forwardingGroupsStore.reset();
  mocks.api.forwardingHostsSnapshot
    .mockReset()
    .mockResolvedValue({ hosts: [forwardingHost], groups: [] });
  mocks.api.forwardingHostImport.mockReset().mockResolvedValue({
    ...sourceHost,
    id: "forwarding-copy",
    name: "Source host copy",
  });
  mocks.invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "forwarding_list" || command === "forwarding_groups_list") return [];
    return [];
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    useWorkspace.setState(originalWorkspace, true);
    useNavigation.setState({ forwardingTarget: null, sidebarPreview: undefined });
  });
  habitStorage.removeItem("tunnelde.forwarding.sources");
  habitStorage.removeItem("tunnelde.forwarding.sourceMap");
});

it("creates a forwarding scoped host editor without adding a host-page host", async () => {
  render(<ForwardingPanel />);
  await screen.findByRole("button", { name: "Forwarding host" });

  fireEvent.click(screen.getByRole("button", { name: "New host" }));

  const editor = useWorkspace.getState().tabs.find((tab) => tab.hostEdit);
  expect(editor?.hostEdit?.scope).toBe("forwarding");
  expect(useHosts.getState().hosts.map((host) => host.id)).toEqual(["source"]);
});

it("opens a forwarding host in a separate workspace tab", async () => {
  render(<ForwardingPanel />);
  await screen.findByRole("button", { name: "Forwarding host" });

  fireEvent.click(screen.getByRole("button", { name: "Forwarding host" }));

  expect(useWorkspace.getState().tabs).toContainEqual(
    expect.objectContaining({
      id: "forwarding-host:forwarding",
      kind: "forwardingHost",
      forwardingHostId: "forwarding",
    }),
  );
});

it("defers legacy imports and pending navigation while previewing the panel", async () => {
  habitStorage.setItem("tunnelde.forwarding.sources", JSON.stringify(["source"]));
  useNavigation.setState({
    sidebarPreview: {
      view: "forwarding",
      previous: { activeSidebar: "hosts", sidebarVisible: true },
    },
    forwardingTarget: { hostId: forwardingHost.id, sessionId: "live", revision: 1 },
  });
  render(<ForwardingPanel />);
  await screen.findByRole("button", { name: "Forwarding host" });
  expect(mocks.api.forwardingHostImport).not.toHaveBeenCalled();
  expect(useWorkspace.getState().tabs).toEqual(originalWorkspace.tabs);
  act(() => useNavigation.setState({ sidebarPreview: undefined }));
  await waitFor(() =>
    expect(mocks.api.forwardingHostImport).toHaveBeenCalledExactlyOnceWith("source"),
  );
  expect(useWorkspace.getState().activeId).toBe("forwarding-host:forwarding");
});

it("imports an SSH host as an independent forwarding copy", async () => {
  render(<ForwardingPanel />);
  await screen.findByRole("button", { name: "Forwarding host" });
  fireEvent.click(screen.getByRole("button", { name: "Import SSH host" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Source host/ }));
  fireEvent.click(screen.getByRole("button", { name: "Import selected (1)" }));

  await waitFor(() =>
    expect(useForwardingHosts.getState().hosts.map((host) => host.id)).toContain("forwarding-copy"),
  );
  expect(mocks.api.forwardingHostImport).toHaveBeenCalledExactlyOnceWith("source");
  expect(useHosts.getState().hosts).toHaveLength(1);
  expect(useForwardingHosts.getState().hosts[0]?.id).not.toBe(sourceHost.id);
  expect(useWorkspace.getState().tabs).toContainEqual(
    expect.objectContaining({
      id: "forwarding-host:forwarding-copy",
      kind: "forwardingHost",
    }),
  );
});

it("keeps an imported forwarding copy when the source host changes", async () => {
  render(<ForwardingPanel />);
  await screen.findByRole("button", { name: "Forwarding host" });
  fireEvent.click(screen.getByRole("button", { name: "Import SSH host" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Source host/ }));
  fireEvent.click(screen.getByRole("button", { name: "Import selected (1)" }));
  await waitFor(() => expect(useForwardingHosts.getState().hosts).toHaveLength(2));

  act(() => {
    useHosts.getState().receiveSavedHost({ ...sourceHost, name: "Source host renamed" });
  });

  expect(useHosts.getState().hosts[0]?.name).toBe("Source host renamed");
  expect(
    useForwardingHosts.getState().hosts.find((host) => host.id === "forwarding-copy")?.name,
  ).toBe("Source host copy");
});

it("imports selected hosts together and retries only failed copies", async () => {
  const second = { ...sourceHost, id: "second", name: "Second host" };
  useHosts.setState({ hosts: [sourceHost, second] });
  let secondAttempts = 0;
  mocks.api.forwardingHostImport.mockImplementation(async (id: string) => {
    if (id === second.id && secondAttempts++ === 0) throw new Error("Second host unavailable");
    return { ...(id === second.id ? second : sourceHost), id: `copy-${id}` };
  });
  render(<ForwardingPanel />);
  await screen.findByRole("button", { name: "Forwarding host" });
  fireEvent.click(screen.getByRole("button", { name: "Import SSH host" }));
  fireEvent.click(screen.getByRole("button", { name: "Select all" }));
  fireEvent.click(screen.getByRole("button", { name: "Import selected (2)" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Second host unavailable");
  expect(useForwardingHosts.getState().hosts.map((host) => host.id)).toContain("copy-source");
  fireEvent.click(screen.getByRole("button", { name: "Import selected (1)" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(mocks.api.forwardingHostImport.mock.calls.map(([id]) => id)).toEqual([
    "source",
    "second",
    "second",
  ]);
  expect(useHosts.getState().hosts).toHaveLength(2);
  expect(useForwardingHosts.getState().hosts).toHaveLength(3);
});
