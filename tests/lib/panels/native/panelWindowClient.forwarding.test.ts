import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createPanelWindowClient } from "@/lib/panels/native/windowClient";

const native = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));

vi.mock("@tauri-apps/api/event", () => ({ listen: native.listen }));

beforeEach(() => {
  native.invoke.mockReset();
  native.listen.mockReset();
});

afterEach(() => vi.restoreAllMocks());

const identity = { windowId: "panel-one", document: "native-document" };

it("submits builtin forwarding mutations through an exact private document/lease without fallback", async () => {
  const client = createPanelWindowClient(identity);
  const lease = { panelId: "forwarding", windowId: identity.windowId, generation: 9 };
  const request = { operation: "stop" as const, id: "rule", revision: "one", runtimeId: null };
  let resolve!: (value: unknown) => void;
  native.invoke.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const pending = client.forwardingMutation(lease, request);
  request.id = "replacement";
  lease.generation = 10;
  expect(native.invoke).toHaveBeenLastCalledWith("panel_window_forwarding", {
    document: identity.document,
    lease: { panelId: "forwarding", windowId: identity.windowId, generation: 9 },
    request: { operation: "stop", id: "rule", revision: "one", runtimeId: null },
  });
  client.dispose();
  resolve(null);
  await expect(pending).rejects.toThrow("disposed");
  await expect(client.forwardingMutation(lease, request)).rejects.toThrow("disposed");
  expect(native.invoke).toHaveBeenCalledTimes(1);
});

it("preserves native forwarding rejection rather than retrying an ordinary forwarding command", async () => {
  const client = createPanelWindowClient(identity);
  native.invoke.mockRejectedValue(new Error("stale panel owner"));
  await expect(
    client.forwardingMutation(
      { panelId: "forwarding", windowId: identity.windowId, generation: 1 },
      { operation: "removeGroup", id: "group", revision: "current" },
    ),
  ).rejects.toThrow("stale panel owner");
  expect(native.invoke).toHaveBeenCalledTimes(1);
  client.dispose();
});

it("captures exact deletion target and original confirmation before native delivery", async () => {
  const client = createPanelWindowClient(identity);
  const lease = { panelId: "forwarding", windowId: identity.windowId, generation: 2 };
  const request = {
    operation: "remove" as const,
    id: "reviewed-rule",
    revision: "reviewed-revision",
    runtimeId: "reviewed-runtime",
    interaction: "original-confirmation",
  };
  native.invoke.mockResolvedValueOnce(null);
  const pending = client.forwardingMutation(lease, request);
  request.runtimeId = "replacement-runtime";
  request.interaction = "replacement-confirmation";
  await pending;
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("panel_window_forwarding", {
    document: identity.document,
    lease,
    request: {
      operation: "remove",
      id: "reviewed-rule",
      revision: "reviewed-revision",
      runtimeId: "reviewed-runtime",
      interaction: "original-confirmation",
    },
  });
  client.dispose();
});

it("captures native probe/trust review and jump credentials without a generic host-key fallback", async () => {
  const client = createPanelWindowClient(identity);
  const lease = { panelId: "forwarding", windowId: identity.windowId, generation: 2 };
  for (const operation of ["probe", "trust"] as const) {
    const common = {
      id: "rule",
      revision: "rule-revision",
      interaction: "original-dialog",
      review: { hostId: "host", revision: "a".repeat(64) },
      credentials: { jump: { password: "request-local" } },
    };
    const request =
      operation === "trust"
        ? { ...common, operation, fingerprint: "SHA256:observed", expectedHostId: "jump" }
        : { ...common, operation };
    const expected = structuredClone(request);
    native.invoke.mockRejectedValueOnce(new Error("original interaction expired"));
    const pending = client.forwardingMutation(lease, request);
    request.review.hostId = "replacement";
    request.credentials.jump.password = "replacement-secret";
    request.interaction = "replacement-dialog";
    await expect(pending).rejects.toThrow("original interaction expired");
    expect(native.invoke).toHaveBeenLastCalledWith("panel_window_forwarding", {
      document: identity.document,
      lease,
      request: expected,
    });
  }
  expect(native.invoke).toHaveBeenCalledTimes(2);
  client.dispose();
});

it("keeps credential intent and original review in one direct native request without replay", async () => {
  const client = createPanelWindowClient(identity);
  const lease = { panelId: "forwarding", windowId: identity.windowId, generation: 2 };
  const request = {
    operation: "saveCredential" as const,
    id: "rule",
    revision: "one",
    interaction: "original-dialog",
    review: { hostId: "host", revision: "a".repeat(64) },
    hostId: "jump",
    password: "request-only-secret",
  };
  const expected = structuredClone(request);
  native.invoke.mockRejectedValueOnce(new Error("original origin retired"));
  const pending = client.forwardingMutation(lease, request);
  request.password = "replacement";
  request.hostId = "foreign";
  request.review.revision = "b".repeat(64);
  await expect(pending).rejects.toThrow("original origin retired");
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("panel_window_forwarding", {
    document: identity.document,
    lease,
    request: expected,
  });
  client.dispose();
});

it("keeps reviewed start credentials in the exact direct request without replaying raw SSH", async () => {
  const client = createPanelWindowClient(identity);
  const lease = { panelId: "forwarding", windowId: identity.windowId, generation: 3 };
  const request = {
    operation: "start" as const,
    id: "rule",
    revision: "rule-revision",
    interaction: "original-consent",
    review: { hostId: "host", revision: "a".repeat(64) },
    credentials: { password: "request-only", jumps: { jump: { passphrase: "hop-only" } } },
  };
  native.invoke.mockRejectedValueOnce(new Error("origin expired"));
  const result = client.forwardingMutation(lease, request);
  request.review.hostId = "replacement";
  request.credentials.password = "replacement-password";
  request.credentials.jumps.jump.passphrase = "replacement-hop";
  await expect(result).rejects.toThrow("origin expired");
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("panel_window_forwarding", {
    document: identity.document,
    lease,
    request: {
      operation: "start",
      id: "rule",
      revision: "rule-revision",
      interaction: "original-consent",
      review: { hostId: "host", revision: "a".repeat(64) },
      credentials: { password: "request-only", jumps: { jump: { passphrase: "hop-only" } } },
    },
  });
  client.dispose();
});

it("captures reviewed test/cancel correlation without falling back to global SSH diagnostic IDs", async () => {
  const client = createPanelWindowClient(identity);
  const lease = { panelId: "forwarding", windowId: identity.windowId, generation: 7 };
  const originalId = "a1234567-89ab-4cde-8fab-0123456789ab";
  const request = {
    operation: "test" as const,
    id: "rule",
    revision: "one",
    interaction: "original-dialog",
    review: { hostId: "host", revision: "a".repeat(64) },
    testId: originalId,
    credentials: { jump: { password: "ephemeral" } },
  };
  const expected = structuredClone(request);
  let reject!: (error: Error) => void;
  native.invoke.mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  const running = client.forwardingMutation(lease, request);
  request.review.hostId = "foreign";
  request.credentials.jump.password = "replacement";
  request.interaction = "replacement-dialog";
  request.testId = "b1234567-89ab-4cde-8fab-0123456789ab";
  native.invoke.mockResolvedValueOnce(null);
  const cancel = {
    operation: "cancelTest" as const,
    testId: originalId,
    interaction: "original-dialog",
  };
  const cancelled = client.forwardingMutation(lease, cancel);
  cancel.interaction = "replacement-dialog";
  cancel.testId = request.testId;
  await cancelled;
  reject(new Error("ssh.testCancelled"));
  await expect(running).rejects.toThrow("ssh.testCancelled");
  expect(native.invoke.mock.calls).toEqual([
    ["panel_window_forwarding", { document: identity.document, lease, request: expected }],
    [
      "panel_window_forwarding",
      {
        document: identity.document,
        lease,
        request: { operation: "cancelTest", testId: originalId, interaction: "original-dialog" },
      },
    ],
  ]);
  native.invoke.mockRejectedValueOnce(new Error("invalid test owner"));
  await expect(client.forwardingMutation(lease, cancel)).rejects.toThrow("invalid test owner");
  expect(native.invoke).toHaveBeenCalledTimes(3);
  client.dispose();
});

it("keeps native key installation request-local and never falls back to raw key setup", async () => {
  const client = createPanelWindowClient(identity);
  const lease = { panelId: "forwarding", windowId: identity.windowId, generation: 4 };
  const request = {
    operation: "installKey" as const,
    id: "rule",
    revision: "displayed",
    interaction: "original-install-consent",
    review: { hostId: "host", revision: "a".repeat(64) },
    password: "ephemeral-password",
    credentials: { jump: { passphrase: "ephemeral-jump" } },
  };
  const expected = structuredClone(request);
  native.invoke.mockRejectedValueOnce(new Error("forward.changed"));
  const pending = client.forwardingMutation(lease, request);
  request.password = "replacement";
  request.credentials.jump.passphrase = "replacement";
  request.review.hostId = "foreign";
  request.interaction = "later-dialog";
  await expect(pending).rejects.toThrow("forward.changed");
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("panel_window_forwarding", {
    document: identity.document,
    lease,
    request: expected,
  });
  client.dispose();
});

it("submits forwarding disconnect through closed native grammar with captured original identity, and rejects late delivery after disposal", async () => {
  const client = createPanelWindowClient(identity);
  const lease = { panelId: "forwarding", windowId: identity.windowId, generation: 9 };
  const request = {
    operation: "disconnect" as const,
    hostId: "host",
    sessionId: "reviewed-session",
    interaction: "original-confirmation",
  };
  let reply!: (value: unknown) => void;
  native.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      }),
  );
  const pending = client.forwardingMutation(lease, request);
  lease.generation = 10;
  request.sessionId = "replacement";
  request.interaction = "later";
  expect(native.invoke).toHaveBeenLastCalledWith("panel_window_forwarding", {
    document: identity.document,
    lease: { panelId: "forwarding", windowId: identity.windowId, generation: 9 },
    request: {
      operation: "disconnect",
      hostId: "host",
      sessionId: "reviewed-session",
      interaction: "original-confirmation",
    },
  });
  client.dispose();
  reply(null);
  await expect(pending).rejects.toThrow("disposed");
  await expect(client.forwardingMutation(lease, request)).rejects.toThrow("disposed");
  expect(native.invoke).toHaveBeenCalledOnce();
});

it("routes forwarding clipboard through its captured native lease without invoking a raw clipboard command", async () => {
  const client = createPanelWindowClient(identity);
  const lease = { panelId: "forwarding", windowId: identity.windowId, generation: 9 };
  const request = { operation: "copyAddress" as const, text: "[::1]:8080" };
  native.invoke.mockResolvedValueOnce(null);
  const pending = client.forwardingMutation(lease, request);
  request.text = "later";
  lease.generation = 10;
  await pending;
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("panel_window_forwarding", {
    document: identity.document,
    lease: { panelId: "forwarding", windowId: identity.windowId, generation: 9 },
    request: { operation: "copyAddress", text: "[::1]:8080" },
  });
  client.dispose();
  await expect(client.forwardingMutation(lease, request)).rejects.toThrow("disposed");
  expect(native.invoke).toHaveBeenCalledOnce();
});

it("observes native provider selection/grant/runtime invalidations without forwarding their payloads", async () => {
  const callbacks: Array<(event: unknown) => void> = [];
  const stops: ReturnType<typeof vi.fn>[] = [];
  native.listen.mockImplementation(async (_name, receive) => {
    callbacks.push(receive);
    const stop = vi.fn();
    stops.push(stop);
    return stop;
  });
  const client = createPanelWindowClient(identity);
  const changed = vi.fn();
  const stop = await client.subscribeForwardingProvider(changed);
  expect(native.listen.mock.calls.map(([name]) => name)).toEqual([
    "ui://panel-windows-changed",
    "settings://changed",
    "plugin:security-changed",
    "plugin://state",
  ]);
  for (const callback of callbacks) callback({ payload: { privateSetting: "not-for-the-plugin" } });
  expect(changed.mock.calls).toEqual([[], [], [], []]);
  stop();
  stop();
  client.dispose();
  for (const callback of callbacks) callback({ payload: "late" });
  expect(changed).toHaveBeenCalledTimes(4);
  for (const release of stops) expect(release).toHaveBeenCalledOnce();
  expect(native.invoke).not.toHaveBeenCalled();
});

it("releases earlier provider observers when a later registration fails", async () => {
  const release = vi.fn();
  native.listen
    .mockResolvedValueOnce(release)
    .mockRejectedValueOnce(new Error("registration failed"));
  const client = createPanelWindowClient(identity);
  await expect(client.subscribeForwardingProvider(vi.fn())).rejects.toThrow("registration failed");
  expect(release).toHaveBeenCalledOnce();
  expect(native.listen).toHaveBeenCalledTimes(2);
  client.dispose();
  expect(release).toHaveBeenCalledOnce();
});

it("does not register more provider observers after disposal and retires a late first registration", async () => {
  let resolve!: (stop: () => void) => void;
  let receive!: () => void;
  native.listen.mockImplementationOnce((_name, callback) => {
    receive = callback;
    return new Promise((done) => {
      resolve = done;
    });
  });
  const release = vi.fn(),
    changed = vi.fn();
  const client = createPanelWindowClient(identity);
  const pending = client.subscribeForwardingProvider(changed);
  client.dispose();
  resolve(release);
  await pending;
  receive();
  expect(native.listen).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(changed).not.toHaveBeenCalled();
});
