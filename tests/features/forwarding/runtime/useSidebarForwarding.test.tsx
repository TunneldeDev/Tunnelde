import { act, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectDialog } from "@/features/connect/ConnectDialog";
import type { ForwardingReadData } from "@/features/forwarding/data/readModel";
import type { ForwardInfo } from "@/features/forwarding/model/contract";
import { useSidebarForwarding } from "@/features/forwarding/runtime/useSidebarForwarding";
import type { SidebarProxy } from "@/features/forwarding/data/sidebarProxies";
import type { Host, SshConnectRequest, SshSession } from "@/lib/api/types";
import { usePanelWindows } from "@/store/workspace/panelWindows";

const proxy = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }));
vi.mock("@/features/forwarding/data/proxy", () => ({ proxyApi: proxy }));
const { start, stop, refresh, reviewHost, showConnect } = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  refresh: vi.fn(),
  reviewHost: vi.fn(),
  showConnect: vi.fn<(props: ComponentProps<typeof ConnectDialog>) => void>(),
}));
vi.mock("@/features/forwarding/runtime/actions", () => ({
  localForwardingActions: { start, stop, refresh },
}));
vi.mock("@/lib/api/connections/review", () => ({
  createReviewedConnection: (host: Host) => ({ review: () => reviewHost(host) }),
}));
vi.mock("@/features/connect/ConnectDialog", () => ({
  ConnectDialog: (props: ComponentProps<typeof ConnectDialog>) => {
    showConnect(props);
    return <div role="dialog" aria-label={props.host.name} />;
  },
}));
vi.mock("@/components/ui/overlay/ConfirmDialog", () => ({
  ConfirmDialog: (props: { onClose: () => void; onConfirm: () => Promise<void> }) => (
    <div role="dialog" aria-label="stop forwarding">
      <button onClick={props.onClose}>Cancel stop</button>
      <button onClick={() => void props.onConfirm()}>Confirm stop</button>
    </div>
  ),
}));
vi.mock("@/lib/api/errors", () => {
  const message = (error: { message?: string }) => error.message ?? String(error);
  return { presentError: message, translateError: message };
});

const host = (id: string, overrides: Partial<Host> = {}): Host => ({
  id,
  name: id,
  host: `${id}.example.test`,
  port: 22,
  username: "test",
  authMethod: "password",
  keyPath: null,
  groupId: null,
  favorite: false,
  color: null,
  tags: [],
  note: null,
  sortOrder: 0,
  lastUsedAt: null,
  createdAt: 0,
  updatedAt: 0,
  ...overrides,
});
const rule = (id: string, hostId = "alpha", overrides: Partial<ForwardInfo> = {}): ForwardInfo => ({
  id,
  hostId,
  name: id,
  mode: "local",
  bindHost: "127.0.0.1",
  bindPort: 12000,
  targetHost: "localhost",
  targetPort: 80,
  active: false,
  revision: `revision-${id}`,
  sessionId: null,
  ...overrides,
});
const session = (hostId: string): SshSession =>
  ({ id: `session-${hostId}`, hostId, purpose: "forwarding" }) as SshSession;
const running = (id: string, hostId = "alpha", overrides: Partial<ForwardInfo> = {}) =>
  rule(id, hostId, {
    active: true,
    sessionId: session(hostId).id,
    runtimeId: `runtime-${id}`,
    ...overrides,
  });
const review = (hostId: string) => ({ hostId, revision: `review-${hostId}` });
const phase = (phase: "retrying" | "starting") => ({ phase, retryAt: null, error: null });
const attempted = () => start.mock.calls.map(([target]) => [target.id, target.revision]);
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

type Inputs = {
  hosts: readonly Host[];
  rules: readonly ForwardInfo[];
  sessions?: ForwardingReadData["sessions"];
  proxies?: SidebarProxy[];
};
const noSessions: ForwardingReadData["sessions"] = [];
function mount(initial: Inputs) {
  let value: ReturnType<typeof useSidebarForwarding>;
  function Harness(inputs: Inputs) {
    value = useSidebarForwarding(
      inputs.hosts,
      inputs.rules,
      inputs.sessions ?? noSessions,
      inputs.proxies,
    );
    return <>{value.dialog}</>;
  }
  const rendered = render(<Harness {...initial} />);
  return {
    value: () => value!,
    rerender: (inputs: Inputs) => rendered.rerender(<Harness {...inputs} />),
    unmount: rendered.unmount,
  };
}
const latestPrompt = () => showConnect.mock.lastCall![0];
const prompts = () => showConnect.mock.calls.map(([props]) => props.host.id);

const previousWindow = usePanelWindows.getState();
beforeEach(() => {
  usePanelWindows.setState({ windowId: "main" });
  proxy.start.mockReset().mockResolvedValue(undefined);
  proxy.stop.mockReset().mockResolvedValue(undefined);
  showConnect.mockReset();
  start.mockReset().mockImplementation(async ({ hostId }) => session(hostId));
  stop.mockReset().mockResolvedValue(undefined);
  refresh.mockReset();
  reviewHost.mockReset().mockImplementation(async (item: Host) => review(item.id));
});
afterEach(() => {
  usePanelWindows.setState(previousWindow, true);
});

describe("sidebar batch forwarding", () => {
  it("counts and starts unique eligible rules only for the selected SSH hosts", async () => {
    const sidebar = mount({
      hosts: [host("alpha"), host("beta"), host("ignored"), host("rdp", { protocol: "rdp" })],
      rules: [
        rule("one"),
        running("running"),
        rule("retrying", "alpha", { automationStatus: phase("retrying") }),
        rule("starting", "alpha", { automationStatus: phase("starting") }),
        running("session-feed-lag", "alpha", { sessionId: "missing" }),
        rule("no-revision", "alpha", { revision: "" }),
        rule("two", "beta"),
        rule("three", "beta"),
        rule("ignored", "ignored"),
        rule("rdp", "rdp"),
      ],
      sessions: [session("alpha")],
    });
    expect(sidebar.value().statusByHostId.get("alpha")).toEqual({
      runningCount: 1,
      startableCount: 1,
      stoppableCount: 1,
      startingCount: 1,
      retryingCount: 1,
    });
    act(() => sidebar.value().start(["alpha", "beta", "alpha", "rdp", "missing"]));
    await waitFor(() => expect(sidebar.value().busy).toBe(false));
    expect(attempted()).toEqual([
      ["one", "revision-one"],
      ["two", "revision-two"],
      ["three", "revision-three"],
    ]);
    expect(start).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: "one" }),
      undefined,
      undefined,
      review("alpha"),
    );
    expect(reviewHost).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("keeps the selected revision snapshot across awaits and continues after a partial failure", async () => {
    const hosts = [host("alpha")];
    const one = rule("one");
    const pending = deferred<SshSession>();
    start.mockImplementationOnce(() => pending.promise);
    const sidebar = mount({
      hosts,
      rules: [one, rule("edited"), rule("started"), rule("failed"), rule("last")],
    });
    const click = sidebar.value().start;
    act(() => {
      click(["alpha"]);
      click(["alpha"]);
    });
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(sidebar.value().busy).toBe(true);
    start.mockRejectedValueOnce(new Error("forward.bindFailed"));
    sidebar.rerender({
      hosts,
      sessions: [session("alpha")],
      rules: [
        one,
        rule("edited", "alpha", { revision: "new" }),
        running("started"),
        rule("failed"),
        rule("last"),
        rule("added"),
      ],
    });
    await act(async () => pending.resolve(session("alpha")));
    expect(sidebar.value().busy).toBe(false);
    expect(attempted()).toEqual([
      ["one", "revision-one"],
      ["failed", "revision-failed"],
      ["last", "revision-last"],
    ]);
    expect(sidebar.value().failures).toEqual([
      {
        operation: "start",
        hostId: "alpha",
        ruleId: "edited",
        ruleName: "edited",
        message: "forward.changed",
      },
      {
        operation: "start",
        hostId: "alpha",
        ruleId: "failed",
        ruleName: "failed",
        message: "forward.bindFailed",
      },
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("uses one reviewed credential submission for the same host and isolates subsequent hosts", async () => {
    start.mockImplementation(async (target, _authority, request?: SshConnectRequest) => {
      if (!request) throw { code: "SSH", message: "ssh.hostKeyUntrusted: alpha" };
      if (target.id === "failed") throw new Error("forward.bindFailed");
      return session(target.hostId);
    });
    const sidebar = mount({
      hosts: [host("alpha"), host("beta")],
      rules: [rule("first"), rule("failed"), rule("same-host"), rule("next-host", "beta")],
    });
    act(() => sidebar.value().start(["alpha", "beta"]));
    await screen.findByRole("dialog", { name: "alpha" });
    expect(sidebar.value().busy).toBe(true);
    const alpha = latestPrompt();
    const credentials = { hostId: "alpha", password: "test-secret" };
    await expect(alpha.connectSession!(credentials)).rejects.toThrow("ssh.connectionChanged");
    expect(start).toHaveBeenCalledOnce();
    expect(alpha).toMatchObject({ purpose: "forwarding", after: "background" });
    await act(async () => {
      const connected = await alpha.connectSession!(credentials, review("alpha"));
      await alpha.onConnected!(connected);
      alpha.onClose();
    });
    await screen.findByRole("dialog", { name: "beta" });
    const beta = latestPrompt();
    const betaCredentials = { hostId: "beta", password: "other-secret" };
    await act(async () => {
      const connected = await beta.connectSession!(betaCredentials, review("beta"));
      await beta.onConnected!(connected);
      beta.onClose();
    });
    expect(start.mock.calls.map(([target, _authority, request]) => [target.id, request])).toEqual([
      ["first", undefined],
      ["first", credentials],
      ["failed", credentials],
      ["same-host", credentials],
      ["next-host", undefined],
      ["next-host", betaCredentials],
    ]);
    expect(new Set(prompts())).toEqual(new Set(["alpha", "beta"]));
    expect(sidebar.value().busy).toBe(false);
    expect(sidebar.value().failures).toMatchObject([{ ruleId: "failed" }]);
  });

  it("keeps an authentication retry on the same rule and advances after a terminal rule failure", async () => {
    start.mockRejectedValueOnce(new Error("ssh.passwordRequired"));
    start.mockRejectedValueOnce(new Error("ssh.authFailed"));
    start.mockRejectedValueOnce(new Error("forward.bindFailed"));
    const sidebar = mount({
      hosts: [host("alpha"), host("beta")],
      rules: [rule("first"), rule("next", "beta")],
    });
    act(() => sidebar.value().start(["alpha", "beta"]));
    await screen.findByRole("dialog", { name: "alpha" });
    const alpha = latestPrompt();
    const credentials = { hostId: "alpha", password: "input" };
    await expect(alpha.connectSession!(credentials, review("alpha"))).rejects.toThrow(
      "ssh.authFailed",
    );
    expect(attempted()).toEqual([
      ["first", "revision-first"],
      ["first", "revision-first"],
    ]);
    expect(sidebar.value().busy).toBe(true);
    await act(async () => {
      await expect(alpha.connectSession!(credentials, review("alpha"))).rejects.toThrow(
        "forward.bindFailed",
      );
    });
    expect(attempted()).toEqual([
      ["first", "revision-first"],
      ["first", "revision-first"],
      ["first", "revision-first"],
      ["next", "revision-next"],
    ]);
    expect(sidebar.value().busy).toBe(false);
    expect(sidebar.value().failures).toMatchObject([
      { ruleId: "first", message: "forward.bindFailed" },
    ]);
  });

  it("abandons the rest of a batch when its credential dialog is cancelled", async () => {
    start.mockRejectedValueOnce(new Error("forward.bindFailed"));
    start.mockRejectedValueOnce(new Error("ssh.passwordRequired"));
    const sidebar = mount({
      hosts: [host("alpha"), host("beta")],
      rules: [rule("failed"), rule("prompt"), rule("remaining", "beta")],
    });
    act(() => sidebar.value().start(["alpha", "beta"]));
    await screen.findByRole("dialog", { name: "alpha" });
    const old = latestPrompt();
    await act(async () => old.onClose());
    expect(sidebar.value().busy).toBe(false);
    expect(sidebar.value().failures).toMatchObject([{ ruleId: "failed" }]);
    await expect(old.connectSession!({ hostId: "alpha" }, review("alpha"))).rejects.toThrow(
      "forward.startCancelled",
    );
    expect(attempted()).toEqual([
      ["failed", "revision-failed"],
      ["prompt", "revision-prompt"],
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("does not schedule additional work after an in-flight prompt submission unmounts", async () => {
    const pending = deferred<SshSession>();
    start.mockRejectedValueOnce(new Error("ssh.passwordRequired"));
    start.mockImplementationOnce(() => pending.promise);
    const sidebar = mount({
      hosts: [host("alpha"), host("beta")],
      rules: [rule("first"), rule("second"), rule("next", "beta")],
    });
    act(() => sidebar.value().start(["alpha", "beta"]));
    await screen.findByRole("dialog", { name: "alpha" });
    const current = latestPrompt();
    const connecting = current.connectSession!({ hostId: "alpha" }, review("alpha"));
    expect(start).toHaveBeenCalledTimes(2);
    sidebar.unmount();
    await act(async () => pending.resolve(session("alpha")));
    await connecting;
    expect(start).toHaveBeenCalledTimes(2);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("confirms stop against captured runtime identities and rejects replacements", async () => {
    const hosts = [host("alpha"), host("beta"), host("other")];
    const sessions = [session("alpha"), session("beta"), session("other")];
    const rules = [
      running("exact"),
      running("replaced"),
      running("legacy", "alpha", { runtimeId: null }),
      running("wrong-session", "alpha", { sessionId: session("other").id }),
      running("selected", "beta"),
      running("unselected", "other"),
      rule("retrying", "beta", { automationStatus: phase("retrying") }),
    ];
    const sidebar = mount({ hosts, rules, sessions });
    act(() => sidebar.value().stop(["alpha", "beta", "alpha"]));
    expect(sidebar.value().busy).toBe(true);
    expect(stop).not.toHaveBeenCalled();
    act(() => screen.getByRole("button", { name: "Cancel stop" }).click());
    expect(sidebar.value().busy).toBe(false);
    expect(stop).not.toHaveBeenCalled();

    act(() => sidebar.value().stop(["alpha", "beta"]));
    sidebar.rerender({
      hosts,
      sessions,
      rules: rules
        .map((item) => (item.id === "replaced" ? { ...item, runtimeId: "new-instance" } : item))
        .concat(running("new-rule")),
    });
    act(() => screen.getByRole("button", { name: "Confirm stop" }).click());
    await waitFor(() => expect(sidebar.value().busy).toBe(false));
    expect(stop.mock.calls).toEqual([
      [
        {
          id: "exact",
          hostId: "alpha",
          name: "exact",
          revision: "revision-exact",
          runtimeId: "runtime-exact",
        },
      ],
      [
        {
          id: "selected",
          hostId: "beta",
          name: "selected",
          revision: "revision-selected",
          runtimeId: "runtime-selected",
        },
      ],
    ]);
    expect(sidebar.value().failures).toMatchObject([
      { operation: "stop", ruleId: "replaced", message: "forward.changed" },
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  });
});

it("starts proxy groups independently of port rules, skips active and missing hosts, and reports partial failures", async () => {
  const first = {
    id: "g1",
    hostId: "alpha",
    name: "Web",
    revision: "r1",
    ports: [7890],
    sessionId: null,
  };
  const sidebar = mount({
    hosts: [host("alpha"), host("beta")],
    rules: [rule("port")],
    proxies: [
      first,
      first,
      { ...first, id: "g2" },
      { ...first, id: "live", sessionId: "active" },
      { ...first, id: "g3", hostId: "beta" },
      { ...first, id: "missing", hostId: "deleted" },
    ],
  });
  proxy.start.mockRejectedValueOnce(new Error("proxy.bindFailed"));
  act(() => sidebar.value().runProxies(["alpha", "alpha", "deleted"], "start"));
  await waitFor(() => expect(sidebar.value().busy).toBe(false));
  expect(proxy.start.mock.calls).toEqual([
    ["g1", "r1"],
    ["g2", "r1"],
  ]);
  expect(start).not.toHaveBeenCalled();
  expect(proxy.stop).not.toHaveBeenCalled();
  expect(sidebar.value().failures).toMatchObject([
    { ruleId: "g1", hostId: "alpha", message: "proxy.bindFailed" },
  ]);
  act(() => sidebar.value().dismissFailures());
  expect(sidebar.value().failures).toEqual([]);
});

it("requires confirmation to stop proxy groups and rejects replaced proxy sessions", async () => {
  const first = {
    id: "g1",
    hostId: "alpha",
    name: "Web",
    revision: "r1",
    ports: [7890],
    sessionId: "s1",
  };
  const second = { ...first, id: "g2", sessionId: "s2" };
  const inputs = {
    hosts: [host("alpha")],
    rules: [running("port")],
    sessions: [session("alpha")],
    proxies: [first, second],
  };
  const sidebar = mount(inputs);
  act(() => sidebar.value().runProxies(["alpha"], "stop"));
  expect(proxy.stop).not.toHaveBeenCalled();
  act(() => screen.getByRole("button", { name: "Cancel stop" }).click());
  expect(sidebar.value().busy).toBe(false);
  expect(proxy.stop).not.toHaveBeenCalled();
  act(() => sidebar.value().runProxies(["alpha"], "stop"));
  sidebar.rerender({ ...inputs, proxies: [{ ...first, sessionId: "new" }, second] });
  act(() => screen.getByRole("button", { name: "Confirm stop" }).click());
  await waitFor(() => expect(sidebar.value().busy).toBe(false));
  expect(proxy.stop).toHaveBeenCalledExactlyOnceWith("g2", "r1", "s2");
  expect(stop).not.toHaveBeenCalled();
  expect(sidebar.value().failures).toMatchObject([{ ruleId: "g1", message: "proxy.changed" }]);
});
