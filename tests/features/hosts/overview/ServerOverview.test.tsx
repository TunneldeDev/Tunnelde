import "@/i18n/i18n";
import type * as TauriCore from "@tauri-apps/api/core";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostTree } from "@/components/layout/hosts/HostTree";
import { executeHostPanelCommand } from "@/features/hosts/panel/execute";
import * as directConnection from "@/lib/session/connections/connectHost";
import { hostPanelSource } from "@/features/hosts/panel/source";
import { ServerOverview } from "@/features/hosts/overview/ServerOverview";
import { api } from "@/lib/api/ipc";
import type { CommandOutcome } from "@/lib/api/connections/batch";
import type { Host, SshSession } from "@/lib/api/types";
import { useHosts } from "@/store/hosts/hosts";
import { useSsh } from "@/store/session/ssh";
import { useWorkspace } from "@/store/workspace";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/diagnosticInvoke", () => ({ diagnosticInvoke: invoke }));
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof TauriCore>()),
  Channel: class {
    constructor(public onmessage: (message: unknown) => void) {}
  },
}));

function host(id: string): Host {
  return {
    id,
    name: `Server ${id}`,
    host: `${id}.example.invalid`,
    port: 22,
    username: "ops",
    groupId: null,
    authMethod: "key",
    keyPath: null,
    favorite: false,
    color: null,
    tags: [id === "b" ? "prod" : "lab"],
    note: null,
    sortOrder: 0,
    lastUsedAt: null,
    createdAt: 1,
    updatedAt: 1,
  };
}

function session(hostId: string, id = hostId): SshSession {
  return {
    id,
    hostId,
    title: hostId,
    address: `ops@${hostId}.example.invalid:22`,
    cols: 120,
    rows: 32,
    connectedAt: 10,
  };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const check = (id: string) =>
  screen.getByRole("checkbox", { name: new RegExp(`Server ${id}`) }) as HTMLInputElement;
const initialHosts = useHosts.getState();
const initialSsh = useSsh.getState();
const initialWorkspace = useWorkspace.getState();
const initialVisibility = document.visibilityState;
const openTerminal = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", undefined);
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  useHosts.setState({ hosts: ["a", "b", "c"].map(host) });
  useWorkspace.setState({ openTerminal, closeSession: vi.fn() });
  vi.spyOn(api, "remoteStats").mockImplementation(() => new Promise(() => {}));
  vi.spyOn(api, "markHostUsed").mockResolvedValue(undefined);
  vi.spyOn(api, "sshDisconnect").mockResolvedValue(undefined);
  invoke.mockImplementation(async (command, args) => {
    if (command === "connection_review_prepare")
      return { review: { hostId: args.displayed.id, revision: "review" }, jumpHosts: [] };
    if (command === "connection_review_connect") {
      if (args.request.hostId === "b") throw new Error("ssh.hostKeyUntrusted");
      return session(args.request.hostId);
    }
    throw new Error(command);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: initialVisibility,
  });
  useHosts.setState(initialHosts);
  useSsh.setState(initialSsh);
  useWorkspace.setState(initialWorkspace);
});

it("opens from a header icon as a workspace panel without adding overview to column settings", async () => {
  render(<HostTree />);
  const overview = button("Server overview");
  expect(overview.closest(".sidebar__head")).toBeTruthy();
  fireEvent.click(button("Columns"));
  expect(screen.queryByRole("menuitem", { name: "Server overview" })).toBeNull();
  fireEvent.click(overview);
  await waitFor(() =>
    expect(useWorkspace.getState().tabs.some((tab) => tab.id === "sidebar:serverOverview")).toBe(
      true,
    ),
  );
  expect(screen.queryByRole("dialog", { name: "Server overview" })).toBeNull();
  const showMain = vi.fn();
  await act(() => executeHostPanelCommand({ operation: "serverOverview" }, showMain));
  expect(showMain).toHaveBeenCalledTimes(1);
  expect(
    useWorkspace.getState().tabs.filter((tab) => tab.id === "sidebar:serverOverview"),
  ).toHaveLength(1);
});

it("selects only available visible saved hosts and clears selection on a new filter", () => {
  useHosts.setState({
    hosts: [
      host("a"),
      host("b"),
      host("c"),
      { ...host("rdp"), protocol: "rdp" },
      {
        ...host("d"),
        source: { pluginName: "Discovered", pluginId: "p", id: "s", entryId: "d", label: "source" },
      },
    ],
  });
  useSsh.setState({
    sessions: [session("a"), session("b")],
    connectingHostIds: ["c"],
    disconnectingSessionIds: ["a"],
  });
  render(<ServerOverview onClose={vi.fn()} />);
  expect(screen.getByText("Saved hosts 3 · Connected 2")).toBeTruthy();
  expect(check("a").disabled).toBe(true);
  expect(check("c").disabled).toBe(true);
  expect(screen.queryByText("Server d")).toBeNull();
  expect(screen.queryByText("Server rdp")).toBeNull();
  fireEvent.click(button("Select visible"));
  expect(screen.getByText("1 selected")).toBeTruthy();
  expect(button("Connect (0)").disabled).toBe(true);
  const search = screen.getByRole("combobox", { name: "Search hosts" });
  fireEvent.change(search, { target: { value: "@tag:lab" } });
  expect(screen.getByText("0 selected")).toBeTruthy();
  expect(button("Select visible").disabled).toBe(true);
  fireEvent.change(search, { target: { value: "@tag:prod" } });
  fireEvent.click(button("Select visible"));
  expect(check("b").checked).toBe(true);
  fireEvent.click(button("Clear selection"));
  expect(check("b").checked).toBe(false);
  fireEvent.change(search, { target: { value: "no-match" } });
  expect(screen.getByText("No matches")).toBeTruthy();
});

it("opens detailed monitors for one host or the selected hosts without a connection dialog", async () => {
  const openMonitor = vi.fn();
  useWorkspace.setState({ openMonitor });
  useSsh.setState({ sessions: [session("a"), session("b")] });
  render(<ServerOverview />);
  fireEvent.click(
    within(check("a").closest(".server-overview__card")!).getByRole("button", {
      name: "Open monitor",
    }),
  );
  await waitFor(() =>
    expect(openMonitor).toHaveBeenCalledWith(expect.objectContaining({ hostId: "a" })),
  );
  openMonitor.mockClear();
  fireEvent.click(check("a"));
  fireEvent.click(check("b"));
  await act(async () => fireEvent.click(button("Open monitor (2)")));
  expect(openMonitor.mock.calls.map(([value]) => value.hostId)).toEqual(["a", "b"]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("awaits direct connection and opens the requested monitor for a disconnected host", async () => {
  const connect = vi.spyOn(directConnection, "connectHostDirectly").mockResolvedValue();
  await expect(
    executeHostPanelCommand({
      operation: "monitor",
      host: hostPanelSource.snapshot().hostTargets.a!,
    }),
  ).resolves.toBe(true);
  expect(connect).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), "monitor");
  connect.mockRestore();
});

it("requires confirmation, uses reviewed connections and keeps failed hosts selected for a new review", async () => {
  useSsh.setState({ sessions: [session("c")] });
  render(<ServerOverview onClose={vi.fn()} />);
  fireEvent.click(check("a"));
  fireEvent.click(check("b"));
  fireEvent.click(check("c"));
  expect(button("Disconnect (1)").disabled).toBe(false);
  fireEvent.click(button("Connect (2)"));
  expect(screen.queryByText("Server c")).toBeNull();
  expect(screen.getByText(/Only trusted host keys/)).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(invoke).not.toHaveBeenCalled();
  expect(screen.getByText("3 selected")).toBeTruthy();
  fireEvent.click(button("Connect (2)"));
  fireEvent.click(button("Confirm connect (2)"));
  await screen.findByText("Processed 2 / 2 · Failed 1");
  expect(screen.getByText("Trust this host key first")).toBeTruthy();
  expect(screen.getByText("Succeeded")).toBeTruthy();
  expect(openTerminal).toHaveBeenCalledExactlyOnceWith(session("a"));
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "connection_review_prepare",
    "connection_review_prepare",
    "connection_review_connect",
    "connection_review_connect",
  ]);
  expect(invoke).toHaveBeenCalledWith("connection_review_connect", {
    review: { hostId: "a", revision: "review" },
    request: { hostId: "a", cols: 120, rows: 32 },
  });
  fireEvent.click(button("Back to overview"));
  expect(check("a").checked).toBe(false);
  expect(check("b").checked).toBe(true);
  expect(check("c").checked).toBe(false);
  expect(screen.getByText("Saved hosts 3 · Connected 2")).toBeTruthy();
});

it("closes only reviewed ordinary sessions, reports partial failure, and continues with the next session", async () => {
  const dedicated = ["mounts", "forwarding", "proxy"].map((purpose) => ({
    ...session("c", purpose),
    purpose,
  }));
  useSsh.setState({
    sessions: [
      session("a"),
      { ...session("a", "extra"), terminal: false },
      session("b"),
      ...dedicated,
    ],
  });
  vi.mocked(api.sshDisconnect).mockRejectedValueOnce(new Error("ssh.sessionBusy"));
  render(<ServerOverview onClose={vi.fn()} />);
  expect(within(check("c").closest("label")!).getByText("Disconnected")).toBeTruthy();
  fireEvent.click(button("Select visible"));
  fireEvent.click(button("Disconnect (2)"));
  expect(screen.getByText(/Save your work first/)).toBeTruthy();
  expect(screen.getByText("2 active sessions")).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(api.sshDisconnect).not.toHaveBeenCalled();
  fireEvent.click(button("Disconnect (2)"));
  act(() => useSsh.getState().acceptSession(session("a", "later")));
  fireEvent.click(button("Confirm disconnect (2)"));
  await screen.findByText("Processed 2 / 2 · Failed 1");
  expect(screen.getByText("Closed 1 / 2 · The session is busy")).toBeTruthy();
  expect(vi.mocked(api.sshDisconnect).mock.calls.flat().sort()).toEqual(["a", "b", "extra"]);
  expect(useSsh.getState().sessions.map((item) => item.id)).toEqual([
    "a",
    "mounts",
    "forwarding",
    "proxy",
    "later",
  ]);
});

it("refuses stale host incarnations and replacement sessions at confirmation", async () => {
  useSsh.setState({ sessions: [session("a"), session("b")] });
  render(<ServerOverview onClose={vi.fn()} />);
  fireEvent.click(button("Select visible"));
  fireEvent.click(button("Disconnect (2)"));
  act(() => {
    useHosts.setState({ hosts: [host("b")] });
    useHosts.setState({ hosts: [host("a"), host("b")] });
    useSsh.setState({ sessions: [session("a"), { ...session("b"), connectedAt: 99 }] });
  });
  fireEvent.click(button("Confirm disconnect (2)"));
  await screen.findByText("Processed 2 / 2 · Failed 2");
  expect(screen.getByText("Session is gone")).toBeTruthy();
  expect(api.sshDisconnect).not.toHaveBeenCalled();
});

it("limits concurrency to four and can stop queued hosts while admitted operations finish", async () => {
  const hosts = ["1", "2", "3", "4", "5", "6"].map(host);
  useHosts.setState({ hosts });
  const release: Array<() => void> = [];
  invoke.mockImplementation(async (command, args) => {
    if (command === "connection_review_prepare")
      return { review: { hostId: args.displayed.id, revision: "review" }, jumpHosts: [] };
    await new Promise<void>((resolve) => release.push(resolve));
    return session(args.request.hostId);
  });
  const close = vi.fn();
  render(<ServerOverview onClose={close} />);
  fireEvent.click(button("Select visible"));
  fireEvent.click(button("Connect (6)"));
  fireEvent.click(button("Confirm connect (6)"));
  await waitFor(() => expect(release).toHaveLength(4));
  expect(screen.getAllByText("Queued")).toHaveLength(2);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
  await act(async () => release[0]!());
  expect(release).toHaveLength(5);
  fireEvent.click(button("Stop queued hosts"));
  await act(async () => release.slice(1).forEach((done) => done()));
  expect(release).toHaveLength(5);
  expect(screen.getAllByText("Succeeded")).toHaveLength(5);
  expect(screen.getByText("Stopped")).toBeTruthy();
  expect(openTerminal).toHaveBeenCalledTimes(5);
});

it("keeps the unsent command while correcting targets and discards it on overview close", async () => {
  const view = render(<ServerOverview onClose={vi.fn()} />);
  fireEvent.click(check("a"));
  fireEvent.click(button("Batch command (1)"));
  const input = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Shell command" });
  const command = "hostname\nuptime";
  fireEvent.change(input(), { target: { value: command } });
  fireEvent.click(button("Back to overview"));
  fireEvent.click(check("a"));
  fireEvent.click(check("b"));
  fireEvent.click(button("Batch command (1)"));
  expect(input().value).toBe(command);
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(button("Review targets (1)"));
  await screen.findByRole("button", { name: "Confirm and run (1)" });
  expect(invoke).toHaveBeenCalledExactlyOnceWith("connection_review_prepare", {
    displayed: expect.objectContaining({ id: "b" }),
  });
  fireEvent.keyDown(window, { key: "Escape" });
  expect(input().value).toBe(command);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(check("b").checked).toBe(true);
  view.unmount();
  render(<ServerOverview onClose={vi.fn()} />);
  fireEvent.click(check("b"));
  fireEvent.click(button("Batch command (1)"));
  expect(input().value).toBe("");
});

it("reviews each selected command target and attributes SSH output to its host", async () => {
  invoke.mockImplementation(async (command, args) => {
    if (command === "connection_review_prepare")
      return {
        review: { hostId: args.displayed.id, revision: `review-${args.displayed.id}` },
        jumpHosts: [],
      };
    if (command === "ssh_batch_execute") {
      const stdout = `output from ${args.review.hostId}`;
      args.output.onmessage({ stdout, stderr: "", truncated: false });
      return {
        output: { stdout, stderr: "", truncated: false },
        exitCode: 0,
        signal: null,
        stopped: false,
      };
    }
    throw new Error(command);
  });

  render(<ServerOverview onClose={vi.fn()} />);
  fireEvent.click(check("a"));
  fireEvent.click(check("b"));
  fireEvent.click(button("Batch command (2)"));

  expect(screen.getByText("Targets (2)")).toBeTruthy();
  expect(screen.getByRole("region", { name: "Server a" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Server b" })).toBeTruthy();
  expect(screen.queryByText("Server c")).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Shell command" }), {
    target: { value: "hostname" },
  });
  fireEvent.click(button("Review targets (2)"));
  await screen.findByRole("button", { name: "Confirm and run (2)" });

  expect(
    invoke.mock.calls
      .filter(([command]) => command === "connection_review_prepare")
      .map(([, args]) => args.displayed.id),
  ).toEqual(["a", "b"]);
  await act(async () => {
    fireEvent.click(button("Confirm and run (2)"));
  });
  await screen.findByText("output from a");
  await screen.findByText("output from b");

  expect(
    within(screen.getByRole("region", { name: "Server a" })).getByText("output from a"),
  ).toBeTruthy();
  expect(
    within(screen.getByRole("region", { name: "Server b" })).getByText("output from b"),
  ).toBeTruthy();
  expect(
    invoke.mock.calls
      .filter(([command]) => command === "ssh_batch_execute")
      .map(([, args]) => args.review.hostId)
      .sort(),
  ).toEqual(["a", "b"]);
  fireEvent.click(button("Back to overview"));
  expect(screen.getByText("0 selected")).toBeTruthy();
});

it("requires a fresh review to retry a failed command and preserves successful output", async () => {
  let retried = false;
  invoke.mockImplementation(async (command, args) => {
    if (command === "connection_review_prepare")
      return {
        review: { hostId: args.displayed.id, revision: `review-${args.displayed.id}` },
        jumpHosts: [],
      };
    if (command === "ssh_batch_execute") {
      if (args.review.hostId === "b" && !retried) {
        retried = true;
        throw new Error("ssh.hostKeyUntrusted");
      }
      return {
        output: { stdout: `output ${args.review.hostId}`, stderr: "", truncated: false },
        exitCode: 0,
        signal: null,
        stopped: false,
      };
    }
    throw new Error(command);
  });
  render(<ServerOverview onClose={vi.fn()} />);
  fireEvent.click(check("a"));
  fireEvent.click(check("b"));
  fireEvent.click(button("Batch command (2)"));
  fireEvent.change(screen.getByRole("textbox", { name: "Shell command" }), {
    target: { value: "hostname" },
  });
  fireEvent.click(button("Review targets (2)"));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm and run (2)" }));
  await screen.findByText("Processed 2 / 2 · Failed 1");
  expect(screen.getByText("output a")).toBeTruthy();

  fireEvent.click(button("Retry failed or stopped (1)"));
  await screen.findByRole("button", { name: "Confirm and run (1)" });
  expect(invoke.mock.calls.filter(([command]) => command === "ssh_batch_execute")).toHaveLength(2);
  fireEvent.click(button("Confirm and run (1)"));
  await screen.findByText("Processed 2 / 2 · Failed 0");

  expect(screen.getByText("output a")).toBeTruthy();
  expect(screen.getByText("output b")).toBeTruthy();
  expect(
    invoke.mock.calls
      .filter(([command]) => command === "connection_review_prepare")
      .map(([, args]) => args.displayed.id),
  ).toEqual(["a", "b", "b"]);
});

it("rejects a changed command host at confirmation while other selected hosts continue", async () => {
  invoke.mockImplementation(async (command, args) => {
    if (command === "connection_review_prepare")
      return { review: { hostId: args.displayed.id, revision: "review" }, jumpHosts: [] };
    if (command === "ssh_batch_execute")
      return {
        output: { stdout: `output ${args.review.hostId}`, stderr: "", truncated: false },
        exitCode: 0,
        signal: null,
        stopped: false,
      };
    throw new Error(command);
  });
  render(<ServerOverview onClose={vi.fn()} />);
  fireEvent.click(check("a"));
  fireEvent.click(check("b"));
  fireEvent.click(button("Batch command (2)"));
  fireEvent.change(screen.getByRole("textbox", { name: "Shell command" }), {
    target: { value: "hostname" },
  });
  fireEvent.click(button("Review targets (2)"));
  await screen.findByRole("button", { name: "Confirm and run (2)" });
  act(() => useHosts.setState({ hosts: [{ ...host("a"), protocol: "rdp" }, host("b")] }));
  fireEvent.click(button("Confirm and run (2)"));
  await screen.findByText("Processed 2 / 2 · Failed 1");
  expect(
    invoke.mock.calls
      .filter(([command]) => command === "ssh_batch_execute")
      .map(([, args]) => args.review.hostId),
  ).toEqual(["b"]);
  fireEvent.click(button("Back to overview"));
  expect(screen.queryByText("Server a")).toBeNull();
  expect(check("b").checked).toBe(false);
});

it("recovers a failed stop in the owning host row while retaining other results", async () => {
  const active = new Map<string, { hostId: string; finish: (value: CommandOutcome) => void }>();
  let stops = 0;
  invoke.mockImplementation(async (command, args) => {
    if (command === "connection_review_prepare")
      return { review: { hostId: args.displayed.id, revision: "review" }, jumpHosts: [] };
    if (command === "ssh_batch_execute")
      return new Promise<CommandOutcome>((finish) => {
        active.set(args.id, { hostId: args.review.hostId, finish });
      });
    if (command === "ssh_batch_stop") {
      stops += 1;
      if (stops === 1) throw new Error("ssh.sessionBusy");
      const target = active.get(args.id)!;
      target.finish({
        output: { stdout: `partial ${target.hostId}`, stderr: "", truncated: false },
        stopped: true,
        exitCode: null,
        signal: null,
      });
      return;
    }
    throw new Error(command);
  });
  render(<ServerOverview onClose={vi.fn()} />);
  fireEvent.click(check("a"));
  fireEvent.click(check("b"));
  fireEvent.click(button("Batch command (2)"));
  fireEvent.change(screen.getByRole("textbox", { name: "Shell command" }), {
    target: { value: "sleep 300" },
  });
  fireEvent.click(button("Review targets (2)"));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm and run (2)" }));
  await waitFor(() => expect(active.size).toBe(2));
  fireEvent.click(button("Stop batch"));
  const first = within(screen.getByRole("region", { name: "Server a" }));
  fireEvent.click(await first.findByRole("button", { name: "Retry" }));
  await screen.findByText("Processed 2 / 2 · Failed 0");
  expect(stops).toBe(3);
  expect(first.getByText("partial a")).toBeTruthy();
  expect(
    within(screen.getByRole("region", { name: "Server b" })).getByText("partial b"),
  ).toBeTruthy();
  expect(button("Retry failed or stopped (2)")).toBeTruthy();
  fireEvent.click(button("Back to overview"));
  expect(screen.getByText("2 selected")).toBeTruthy();
  fireEvent.click(button("Batch command (2)"));
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Shell command" }).value).toBe(
    "",
  );
});

it("samples one matching SSH session per visible server and skips stale and dedicated connections", async () => {
  useSsh.setState({
    sessions: [
      session("a", "overview-sample-a"),
      session("a", "overview-sample-a-extra"),
      { ...session("b"), address: "old@example.org:22" },
      { ...session("c"), purpose: "forwarding" },
    ],
  });
  vi.mocked(api.remoteStats).mockResolvedValueOnce({
    cpuPercent: 25,
    memoryUsed: 1,
    memoryTotal: 4,
    diskUsed: 3,
    diskTotal: 4,
    load: [0.5, 0.7, 0.9],
    sampledAt: Date.now(),
  } as Awaited<ReturnType<typeof api.remoteStats>>);
  const view = render(<ServerOverview onClose={vi.fn()} />);
  await waitFor(() => expect(api.remoteStats).toHaveBeenCalledExactlyOnceWith("overview-sample-a"));
  expect(await screen.findByText(/0.50.*0.70.*0.90/)).toBeTruthy();
  expect(api.remoteStats).toHaveBeenCalledExactlyOnceWith("overview-sample-a");
  view.unmount();
});

it("samples the native IPv6 endpoint while showing an unambiguous address and port", async () => {
  const ipv6 = { ...host("a"), host: "2001:db8::10", port: 2222 };
  useHosts.setState({ hosts: [ipv6] });
  useSsh.setState({
    sessions: [
      { ...session("a", "old-port"), address: "ops@2001:db8::10:22" },
      { ...session("a", "current-ipv6"), address: "ops@2001:db8::10:2222" },
    ],
  });
  vi.mocked(api.remoteStats).mockResolvedValueOnce({
    cpuPercent: 42,
    sampledAt: Date.now(),
  } as Awaited<ReturnType<typeof api.remoteStats>>);
  render(<ServerOverview onClose={vi.fn()} />);
  expect(screen.getByText("ops@[2001:db8::10]:2222")).toBeTruthy();
  expect(api.remoteStats).toHaveBeenCalledExactlyOnceWith("current-ipv6");
  expect(await screen.findByText("42%")).toBeTruthy();
});

it("distinguishes a sampling failure from a disconnected server in the card status", async () => {
  useSsh.setState({ sessions: [session("a", "failed-sample")] });
  vi.mocked(api.remoteStats).mockRejectedValueOnce(new Error("ssh.sessionBusy"));
  render(<ServerOverview onClose={vi.fn()} />);
  const card = within(check("a").closest(".server-overview__card")!);
  expect((await card.findByRole("status")).textContent).toContain("The session is busy");
  expect(within(check("b").closest(".server-overview__card")!).queryByRole("status")).toBeNull();
});
