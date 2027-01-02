import "@/i18n/i18n";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Host, HostsSnapshot } from "@/lib/api/types";
import { forwardingHostActions } from "@/features/forwarding/hostActions";
import { ForwardingPanelView } from "@/features/forwarding/components/ForwardingPanelView";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";
import { forwardingSourceIds, forwardingSourceTarget } from "@/features/forwarding/data/sources";
import { ContextMenuHost } from "@/components/ui/overlay/ContextMenu";
import { useHosts } from "@/store/hosts/hosts";
import { useWorkspace } from "@/store/workspace";
import { useDialogs } from "@/store/ui/dialogs";
import { useContextMenu } from "@/store/ui/contextMenu";
import { habitStorage } from "@/lib/habits/storage";

const mocks = vi.hoisted(() => ({
  forwardingHostDelete: vi.fn(),
  forwardingHostsSnapshot: vi.fn(),
  forwardingHostsReorder: vi.fn(),
}));
vi.mock("@/lib/api/ipc", () => ({ isTauri: () => true, api: mocks }));
vi.mock("@/components/layout/panels/WorkbenchPanel", () => ({
  useWorkbenchPanel: () => null,
  PanelHeader: () => <header />,
}));
const source = { id: "source", name: "Original SSH host", protocol: "ssh" } as Host;
const host = { ...source, id: "forwarding", name: "Forwarding copy" };
const original = useWorkspace.getState();

beforeEach(() => {
  mocks.forwardingHostDelete.mockReset().mockResolvedValue(undefined);
  mocks.forwardingHostsReorder.mockReset().mockResolvedValue(undefined);
  useHosts.setState({ hosts: [source] });
  useForwardingHosts.setState({ hosts: [host], loaded: true, loading: false });
  habitStorage.setItem("tunnelde.forwarding.sources", JSON.stringify([source.id]));
  habitStorage.setItem("tunnelde.forwarding.sourceMap", JSON.stringify({ [source.id]: host.id }));
  useWorkspace.setState({
    tabs: [],
    panes: [{ id: "pane-1", tabIds: [], activeId: null }],
    activePaneId: "pane-1",
    activeId: null,
    split: null,
  });
});
afterEach(() => {
  cleanup();
  useWorkspace.setState(original, true);
  useContextMenu.setState({ menu: null });
  useDialogs.setState({ dialog: { kind: "none" } });
  habitStorage.removeItem("tunnelde.forwarding.sources");
  habitStorage.removeItem("tunnelde.forwarding.sourceMap");
});

it("exposes edit and delete through the row overflow and right click", () => {
  render(
    <>
      <ForwardingPanelView
        hosts={[host]}
        hostsLoading={false}
        sessions={[]}
        rules={[]}
        error={null}
        onOpenHost={vi.fn()}
        hostActions={forwardingHostActions}
      />
      <ContextMenuHost />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: /More.*Forwarding copy/ }));
  expect(screen.getByRole("menuitem", { name: "Edit" })).toBeTruthy();
  fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
  expect(useWorkspace.getState().tabs.find((tab) => tab.hostEdit)?.hostEdit).toMatchObject({
    scope: "forwarding",
    initial: host,
  });
  fireEvent.contextMenu(screen.getByRole("button", { name: "Forwarding copy" }), {
    clientX: 10,
    clientY: 20,
  });
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  expect(useDialogs.getState().dialog.kind).toBe("confirm");
  expect(mocks.forwardingHostDelete).not.toHaveBeenCalled();
});

it("keeps port forwarding and proxy commands distinct in both row menus", () => {
  const start = vi.fn();
  const stop = vi.fn();
  const runProxies = vi.fn();
  const onOpenHost = vi.fn();
  render(
    <>
      <ForwardingPanelView
        hosts={[host]}
        hostsLoading={false}
        sessions={[]}
        rules={[]}
        error={null}
        onOpenHost={onOpenHost}
        hostActions={forwardingHostActions}
        batch={{
          start,
          stop,
          runProxies,
          busy: false,
          failures: [],
          dismissFailures: vi.fn(),
          proxiesByHost: new Map(),
          statusByHostId: new Map([
            [
              host.id,
              {
                startableCount: 1,
                stoppableCount: 1,
                runningCount: 1,
                startingCount: 0,
                retryingCount: 0,
                proxyStoppedCount: 1,
                proxyRunningCount: 1,
              },
            ],
          ]),
        }}
      />
      <ContextMenuHost />
    </>,
  );

  const overflow = screen.getByRole("button", { name: `More · ${host.name}` });
  const rowHost = screen.getByRole("button", { name: new RegExp(`^${host.name}`) });
  const commands = [
    ["Start port forwarding", start, [host.id]],
    ["Stop port forwarding", stop, [host.id]],
    ["Start proxy groups", runProxies, [host.id], "start"],
    ["Stop proxy groups", runProxies, [host.id], "stop"],
  ] as const;
  for (const openMenu of [() => fireEvent.click(overflow), () => fireEvent.contextMenu(rowHost)]) {
    for (const [label, action, ids, ...args] of commands) {
      openMenu();
      const item = within(screen.getByRole("menu")).getByRole("menuitem", {
        name: `${label} · ${host.name}`,
      });
      expect(item.textContent).toBe(label);
      fireEvent.click(item);
      expect(action).toHaveBeenLastCalledWith(ids, ...args);
    }
  }
  expect(start).toHaveBeenCalledTimes(2);
  expect(stop).toHaveBeenCalledTimes(2);
  expect(runProxies).toHaveBeenCalledTimes(4);
  expect(onOpenHost).not.toHaveBeenCalled();
});

it("moves forwarding hosts and persists the resulting order", async () => {
  const second = { ...host, id: "forwarding-second", name: "Second forwarding copy" };
  useForwardingHosts.setState({ hosts: [host, second], loaded: true, loading: false });

  useForwardingHosts.getState().moveHost(second.id, host.id);

  expect(useForwardingHosts.getState().hosts.map((item) => item.id)).toEqual([second.id, host.id]);
  await waitFor(() =>
    expect(mocks.forwardingHostsReorder).toHaveBeenCalledWith([second.id, host.id]),
  );
});

it("deletes only the forwarding copy after confirmation and allows reimport", async () => {
  useWorkspace.getState().openForwardingHost(host);
  forwardingHostActions(host)[1]!.onSelect!();
  const dialog = useDialogs.getState().dialog;
  if (dialog.kind !== "confirm") throw new Error("Expected delete confirmation");
  await act(async () => dialog.onConfirm());
  expect(mocks.forwardingHostDelete).toHaveBeenCalledExactlyOnceWith(host.id);
  expect(useForwardingHosts.getState().hosts).toEqual([]);
  expect(useHosts.getState().hosts).toEqual([source]);
  expect(forwardingSourceIds()).toEqual([]);
  expect(forwardingSourceTarget(source.id)).toBeNull();
  expect(useWorkspace.getState().tabs.some((tab) => tab.forwardingHostId === host.id)).toBe(false);
});

it("preserves the host and its source mapping after a failed delete", async () => {
  mocks.forwardingHostDelete.mockRejectedValue(new Error("Cannot remove host"));
  forwardingHostActions(host)[1]!.onSelect!();
  const dialog = useDialogs.getState().dialog;
  if (dialog.kind !== "confirm") throw new Error("Expected delete confirmation");
  await dialog.onConfirm();
  expect(useForwardingHosts.getState().hosts).toEqual([host]);
  expect(forwardingSourceTarget(source.id)).toBe(host.id);
});

it("keeps a stale list response from restoring a deleted forwarding host", async () => {
  let finish!: (snapshot: HostsSnapshot) => void;
  mocks.forwardingHostsSnapshot.mockReturnValue(
    new Promise<HostsSnapshot>((resolve) => (finish = resolve)),
  );
  const loading = useForwardingHosts.getState().load();
  expect(await useForwardingHosts.getState().deleteHost(host.id)).toBe(true);
  finish({ hosts: [host], groups: [] });
  expect(await loading).toBe(false);
  expect(useForwardingHosts.getState().hosts).toEqual([]);
});
