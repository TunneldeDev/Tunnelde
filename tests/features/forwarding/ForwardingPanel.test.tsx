import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@/lib/api/ipc", () => ({ isTauri: () => true, api: {} }));
import "@/i18n/i18n";
import { ForwardingPanel } from "@/features/forwarding/ForwardingPanel";
import { forwardingStore } from "@/features/forwarding/data/store";
import { forwardingGroupsStore } from "@/features/forwarding/data/groups";
import { useHosts } from "@/store/hosts/hosts";
import { useSsh } from "@/store/session/ssh";
import { useNavigation } from "@/store/workspace/navigation";
import { useDialogs } from "@/store/ui/dialogs";
import { useWorkspace } from "@/store/workspace";
import type { Host } from "@/lib/api/types";
import { habitStorage } from "@/lib/habits/storage";

beforeEach(() => {
  habitStorage.removeItem("tunnelde.forwarding.sources");
  useDialogs.getState().close();
  useNavigation.setState({ forwardingTarget: null });
  useHosts.setState({
    hosts: [
      { id: "one", name: "Server one" },
      { id: "two", name: "Server two" },
    ] as Host[],
  });
  invokeMock.mockResolvedValue([]);
  useSsh.setState({ sessions: [] });
  forwardingStore.reset();
  forwardingGroupsStore.reset();
  const base = {
    name: "Forward",
    mode: "local",
    bindHost: "127.0.0.1",
    bindPort: 8080,
    targetHost: "localhost",
    targetPort: 80,
    sessionId: null,
  };
  invokeMock.mockReset().mockResolvedValue([
    { ...base, id: "a", hostId: "one", active: true },
    { ...base, id: "b", hostId: "one", active: false },
    { ...base, id: "c", hostId: "two", active: true },
  ]);
});
it("imports an SSH host without creating a host-list entry", async () => {
  useHosts.setState({
    hosts: [
      {
        id: "one",
        name: "Server one",
        protocol: "ssh",
        host: "server-one",
        port: 22,
        username: "user",
      },
    ] as Host[],
    loaded: true,
    loading: false,
  });
  invokeMock.mockResolvedValue([]);
  render(<ForwardingPanel />);
  await act(async () => {});
  expect(screen.getByText("No forwarding hosts")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Import SSH host" }));
  fireEvent.click(screen.getByRole("button", { name: /Server one/ }));
  expect(screen.getByRole("button", { name: "All forwarding hosts" })).toBeTruthy();
  expect(useWorkspace.getState().tabs.some((tab) => tab.hostEdit)).toBe(false);
  expect(useHosts.getState().hosts).toHaveLength(1);
  expect(habitStorage.getItem("tunnelde.forwarding.sources")).toBe(JSON.stringify(["one"]));
});
it("explains how to add an SSH host when the import list is empty", () => {
  useHosts.setState({ hosts: [], loaded: true, loading: false });
  render(<ForwardingPanel />);
  fireEvent.click(screen.getByRole("button", { name: "Import SSH host" }));
  expect(screen.getByRole("dialog", { name: "Import SSH host" }).textContent).toContain(
    "Create an SSH host in Hosts first",
  );
});
it("opens the existing panel for the originating host and SSH session", async () => {
  useSsh.setState({
    sessions: ["other", "current"].map((id) => ({
      id,
      hostId: "two",
      title: id,
      address: "server:22",
      cols: 80,
      rows: 24,
      connectedAt: 0,
    })),
  });
  render(<ForwardingPanel />);
  await act(async () => {
    useNavigation.getState().showForwarding("two", "current");
  });
  expect(screen.getByRole("button", { name: "All forwarding hosts" })).toBeTruthy();
  expect(screen.getAllByText("Server two").length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "SSH session" })).toBeNull();
  expect(useNavigation.getState().activeSidebar).toBe("forwarding");
  act(() =>
    useWorkspace
      .getState()
      .splitTab("sidebar:forwarding", "row", "after", useWorkspace.getState().activePaneId),
  );
  act(() => useWorkspace.getState().toggleDockedSidebar("forwarding"));
  expect(useWorkspace.getState().tabs.find((tab) => tab.id === "sidebar:forwarding")?.hidden).toBe(
    true,
  );
  await act(async () => {
    useNavigation.getState().showForwarding("two", "other");
  });
  expect(
    useWorkspace.getState().tabs.find((tab) => tab.id === "sidebar:forwarding")?.hidden,
  ).not.toBe(true);
  expect(screen.queryByRole("button", { name: "SSH session" })).toBeNull();
});
it("shows forwarding status across hosts and opens one host manager without creating a terminal", async () => {
  render(<ForwardingPanel />);
  const first = await screen.findByRole("button", { name: /Server one/ });
  expect(screen.getByRole("button", { name: /Server two/ })).toBeTruthy();
  expect(first.textContent).not.toContain("Running");
  expect(invokeMock.mock.calls.filter(([command]) => command === "forwarding_list")).toHaveLength(
    1,
  );
  fireEvent.click(first);
  expect(screen.getByRole("button", { name: "All forwarding hosts" })).toBeTruthy();
  expect(await screen.findByRole("button", { name: "Add forward" })).toBeTruthy();
  expect(document.querySelector(".forwarding.card")).not.toBeNull();
  expect(document.querySelector(".proxy-section.card")).not.toBeNull();
});
