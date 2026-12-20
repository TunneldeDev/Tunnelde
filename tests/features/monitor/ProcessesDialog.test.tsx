import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSsh } from "@/store/session/ssh";
import type { RemoteProcess } from "@/lib/api/types";

const {
  remoteProcesses,
  remoteKill,
  remoteKillTree,
  remoteProcessExecutable,
  remoteProcessLaunch,
} = vi.hoisted(() => ({
  remoteProcesses: vi.fn(),
  remoteKill: vi.fn(),
  remoteKillTree: vi.fn(),
  remoteProcessExecutable: vi.fn(),
  remoteProcessLaunch: vi.fn(),
}));
vi.mock("@/lib/api/ipc", () => ({
  isTauri: () => false,
  api: {
    remoteProcesses,
    remoteKill,
    remoteKillTree,
    remoteProcessExecutable,
    remoteProcessLaunch,
  },
}));
import i18n from "@/i18n/i18n";
import { ProcessesDialog } from "@/features/monitor/ProcessesDialog";
import { useDialogs } from "@/store/ui/dialogs";

const process = (overrides: Partial<RemoteProcess> = {}): RemoteProcess => ({
  pid: 42,
  name: "worker",
  cpu: 291,
  cpuTotal: 36.375,
  memory: 10,
  rss: 1048576,
  startedAtTicks: 123,
  userName: "alice",
  groupName: "developers",
  uid: 1000,
  gid: 100,
  parentPid: 1,
  threads: 4,
  state: "Sl",
  ...overrides,
});
beforeEach(async () => {
  useSsh.setState({
    sessions: ["s", "old", "new", "other"].map((id) => ({
      id,
      hostId: id,
      title: id,
      connectedAt: 0,
      address: "localhost",
      cols: 80,
      rows: 24,
    })),
  });
  remoteProcesses.mockReset();
  remoteKill.mockReset().mockResolvedValue(undefined);
  remoteProcessLaunch.mockReset().mockResolvedValue(888);
  remoteKillTree.mockReset().mockResolvedValue(undefined);
  remoteProcessExecutable.mockReset().mockResolvedValue("/opt/bin/worker");
  await i18n.changeLanguage("en-US");
});
afterEach(() => {
  cleanup();
  useDialogs.getState().close();
});

describe("process manager", () => {
  it("filters listening ports and stops their owner through the identity-checked action", async () => {
    remoteProcesses.mockResolvedValue([
      process({ listeners: [{ protocol: "tcp", address: "::", port: 8080 }] }),
      ...Array.from({ length: 100 }, (_, index) =>
        process({ pid: index + 55, name: `other-worker-${index}` }),
      ),
    ]);
    render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
    fireEvent.click(await screen.findByText("worker"));
    const details = screen.getByRole("region", { name: "Process details" });
    expect(within(details).getByText("TCP [::]:8080")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    fireEvent.click(within(details).getByRole("button", { name: "Filter this port" }));
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe(
      "@port:8080 @protocol:tcp",
    );
    expect(screen.getByText("Page 1 of 1")).toBeTruthy();
    expect(screen.queryByText(/other-worker/)).toBeNull();
    fireEvent.click(within(details).getByRole("button", { name: "Stop" }));
    const confirmation = useDialogs.getState().dialog;
    if (confirmation.kind !== "confirm") throw Error("missing confirmation");
    await act(async () => confirmation.onConfirm());
    expect(remoteKill).toHaveBeenCalledWith("s", 42, 123);
  });

  it("does not show processes from a previous server or accept its late result", async () => {
    let first!: (items: RemoteProcess[]) => void;
    let second!: (items: RemoteProcess[]) => void;
    remoteProcesses
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            first = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            second = resolve;
          }),
      );
    const view = render(<ProcessesDialog sessionId="old" onClose={() => undefined} />);
    await waitFor(() => expect(remoteProcesses).toHaveBeenCalledWith("old"));
    view.rerender(<ProcessesDialog sessionId="new" onClose={() => undefined} />);
    await waitFor(() => expect(remoteProcesses).toHaveBeenCalledWith("new"));
    await act(async () => second([process({ name: "new-server-process" })]));
    expect(await screen.findByText("new-server-process")).toBeTruthy();
    await act(async () => first([process({ name: "old-server-process" })]));
    expect(screen.queryByText("old-server-process")).toBeNull();
    expect(screen.getByText("new-server-process")).toBeTruthy();
  });

  it("shows normalized CPU, IO, TCP, GPU and selectable user/group details; unknown metrics stay unknown", async () => {
    remoteProcesses.mockResolvedValue([
      process({
        diskReadRate: 1024,
        diskWriteRate: 2048,
        networkRxRate: 4096,
        networkTxRate: 8192,
        gpuPercent: 75,
        gpuMemory: 2097152,
      }),
      process({ pid: 55, name: "root-worker", cpuTotal: undefined, userName: "root" }),
    ]);
    render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
    const worker = await screen.findByText("worker");
    expect(screen.getByText("36.4%")).toBeTruthy();
    expect(screen.queryByText("291.0%")).toBeNull();
    expect(screen.getByText("1.0 KB/s")).toBeTruthy();
    expect(screen.getByText("8.0 KB/s")).toBeTruthy();
    expect(screen.getByText("75.0%")).toBeTruthy();
    expect(screen.getByText("2.0 MB")).toBeTruthy();
    expect(
      within(screen.getByText("root-worker").closest("tr")!).getAllByText("—").length,
    ).toBeGreaterThan(2);
    fireEvent.click(worker);
    const details = screen.getByRole("region", { name: "Process details" });
    expect(within(details).getByText("developers")).toBeTruthy();
    expect(within(details).getByText("291.0%")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "root" } });
    expect(screen.queryByText("36.4%")).toBeNull();
    expect(screen.getByText("root-worker")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "1000" } });
    expect(screen.getByText("36.4%")).toBeTruthy();
  });

  it("sorts numerically with unknown values last and renders only a page", async () => {
    remoteProcesses.mockResolvedValue(
      Array.from({ length: 140 }, (_, i) =>
        process({ pid: i + 2, name: `worker-${i}`, cpuTotal: i === 0 ? undefined : i / 2 }),
      ),
    );
    render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
    await screen.findByText("worker-139");
    expect(screen.getAllByRole("row")).toHaveLength(101);
    expect(screen.queryByText("worker-0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "CPU" }));
    expect(screen.getAllByRole("row")[1]!.textContent).toContain("worker-1");
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("worker-0")).toBeTruthy();
  });

  it("guards stop with process identity and never stops after the owning server changed", async () => {
    remoteProcesses.mockResolvedValue([process()]);
    const view = render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
    fireEvent.click(await screen.findByText("worker"));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    const confirmation = useDialogs.getState().dialog;
    expect(confirmation.kind).toBe("confirm");
    if (confirmation.kind !== "confirm") throw Error("missing confirmation");
    await act(async () => confirmation.onConfirm());
    expect(remoteKill).toHaveBeenCalledWith("s", 42, 123);
    view.rerender(<ProcessesDialog sessionId="other" onClose={() => undefined} />);
    await act(async () => confirmation.onConfirm());
    expect(remoteKill).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => confirmation.onConfirm());
    expect(remoteKill).toHaveBeenCalledTimes(1);
  });

  it("does not keep selection when a PID has been reused", async () => {
    remoteProcesses
      .mockResolvedValueOnce([process()])
      .mockResolvedValue([process({ startedAtTicks: 456 })]);
    render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
    fireEvent.click(await screen.findByText("worker"));
    expect((screen.getByRole("button", { name: "Stop" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Stop" }) as HTMLButtonElement).disabled).toBe(
        true,
      ),
    );
    expect(screen.queryByRole("region", { name: "Process details" })).toBeNull();
  });
});

it("consumes each native confirmation once even before a pending kill resolves", async () => {
  remoteProcesses.mockResolvedValue([process()]);
  let resolve!: () => void;
  remoteKill.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        resolve = done;
      }),
  );
  render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
  fireEvent.click(await screen.findByText("worker"));
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  const confirmation = useDialogs.getState().dialog;
  if (confirmation.kind !== "confirm") throw Error("missing confirmation");
  let pending!: Promise<void>;
  act(() => {
    pending = confirmation.onConfirm() as Promise<void>;
  });
  await act(async () => confirmation.onConfirm());
  expect(remoteKill).toHaveBeenCalledTimes(1);
  await act(async () => {
    resolve();
    await pending;
  });
  await act(async () => confirmation.onConfirm());
  expect(remoteKill).toHaveBeenCalledTimes(1);
});

it("does not act on a reused PID while confirmation is open", async () => {
  remoteProcesses
    .mockResolvedValueOnce([process()])
    .mockResolvedValue([process({ startedAtTicks: 999 })]);
  render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
  fireEvent.click(await screen.findByText("worker"));
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  const confirmation = useDialogs.getState().dialog;
  if (confirmation.kind !== "confirm") throw Error("missing confirmation");
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Process details" })).toBeNull());
  await act(async () => confirmation.onConfirm());
  expect(remoteKill).not.toHaveBeenCalled();
});

it("supports page sizes, first/last navigation and validated direct jumps", async () => {
  remoteProcesses.mockResolvedValue(
    Array.from({ length: 245 }, (_, i) => process({ pid: i + 2, name: `task-${i}`, cpuTotal: i })),
  );
  render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
  await screen.findByText("task-244");
  fireEvent.click(screen.getByRole("button", { name: "Rows per page" }));
  fireEvent.click(screen.getByRole("option", { name: "25 / page" }));
  expect(screen.getAllByRole("row")).toHaveLength(26);
  expect(screen.getByText("Page 1 of 10")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Last page" }));
  expect(screen.getAllByRole("row")).toHaveLength(21);
  expect(screen.getByText("Page 10 of 10")).toBeTruthy();
  fireEvent.change(screen.getByRole("spinbutton", { name: "Go to page" }), {
    target: { value: "3" },
  });
  fireEvent.click(screen.getByRole("button", { name: /^Go$/ }));
  expect(screen.getByText("Page 3 of 10")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "First page" }));
  expect(screen.getByText("Page 1 of 10")).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "task-244" } });
  expect(screen.getByText("Page 1 of 1")).toBeTruthy();
  expect(screen.getAllByRole("row")).toHaveLength(2);
});

it("opens row actions with pointer and keyboard, and confirms tree termination", async () => {
  remoteProcesses.mockResolvedValue([process()]);
  render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
  const row = (await screen.findByText("worker")).closest("tr")!;
  fireEvent.contextMenu(row, { clientX: 40, clientY: 50 });
  const { useContextMenu } = await import("@/store/ui/contextMenu");
  let menu = useContextMenu.getState().menu!;
  expect(menu.items.map((item) => item.label)).toEqual([
    "Process details",
    "Open file location",
    "Stop",
    "Stop process tree",
  ]);
  act(() => menu.items[3]!.onSelect());
  expect(useDialogs.getState().dialog.kind).toBe("confirm");
  const confirm = useDialogs.getState().dialog;
  if (confirm.kind !== "confirm") throw Error("missing confirmation");
  expect(confirm.body).toContain("current descendants");
  await act(async () => confirm.onConfirm());
  expect(remoteKillTree).toHaveBeenCalledWith("s", 42, 123);
  fireEvent.keyDown(row, { key: "F10", shiftKey: true });
  menu = useContextMenu.getState().menu!;
  expect(menu.trigger).toBe(row);
  useContextMenu.getState().close();
});

it.each([
  ["/opt/bin/worker", "/opt/bin"],
  ["/C:/Program Files/Worker/worker.exe", "/C:/Program Files/Worker"],
  ["/C:/worker.exe", "/C:/"],
])("opens the remote executable directory for %s", async (executable, directory) => {
  remoteProcessExecutable.mockResolvedValue(executable);
  remoteProcesses.mockResolvedValue([process()]);
  const { useWorkspace } = await import("@/store/workspace");
  const open = vi.spyOn(useWorkspace.getState(), "openFilePane");
  render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
  fireEvent.contextMenu((await screen.findByText("worker")).closest("tr")!);
  const { useContextMenu } = await import("@/store/ui/contextMenu");
  await act(async () => useContextMenu.getState().menu!.items[1]!.onSelect());
  expect(remoteProcessExecutable).toHaveBeenCalledWith("s", 42, 123);
  expect(open).toHaveBeenCalledWith(
    expect.objectContaining({
      source: { kind: "remote", sessionId: "s" },
      path: directory,
      ownerSessionId: "s",
    }),
    "worker",
  );
  open.mockRestore();
  useContextMenu.getState().close();
});

it("submits a new remote task with the exact command and working directory", async () => {
  remoteProcesses.mockResolvedValue([process()]);
  render(<ProcessesDialog sessionId="s" onClose={() => undefined} />);
  await screen.findByText("worker");
  fireEvent.click(screen.getByRole("button", { name: "Run new task" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Shell command" }), {
    target: { value: "sleep 60 & wait" },
  });
  fireEvent.change(
    screen.getByRole("textbox", { name: "Working directory (optional, absolute path)" }),
    { target: { value: "/tmp/with spaces" } },
  );
  fireEvent.click(screen.getByRole("button", { name: /^Run$/ }));
  expect(await screen.findByText("Task submitted · PID 888")).toBeTruthy();
  expect(remoteProcessLaunch).toHaveBeenCalledWith("s", "sleep 60 & wait", "/tmp/with spaces");
});
