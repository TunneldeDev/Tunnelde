import { afterEach, expect, it, vi } from "vitest";
import { diagnosticInvoke } from "@/lib/api/diagnosticInvoke";
import { clearLocalDiagnostics, getLocalDiagnostics } from "@/lib/diagnostics";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  invoke.mockReset();
  clearLocalDiagnostics();
});
it("separates recurring RDP failures and retains only safe panel metadata", async () => {
  const lease = { panelId: "rdp:private-session", generation: 7 };
  const failure = () => Promise.reject({ code: "validation", message: "rdp.frameUnavailable" });
  invoke.mockImplementation(failure);
  const send = (action: string) =>
    diagnosticInvoke("panel_window_rdp", {
      document: "private-document",
      request: {
        action,
        ...(action === "session" ? { target: { kind: "owned", lease } } : { lease }),
        request: { password: "private-credential", text: "private-text" },
      },
    });
  const frame = () =>
    diagnosticInvoke("panel_window_rdp_frame", { lease, generation: 32, after: 6 });
  for (let i = 0; i < 2; i++) {
    await expect(send("input")).rejects.toBeDefined();
    invoke.mockResolvedValueOnce(null);
    await send("session");
    await expect(frame()).rejects.toBeDefined();
  }
  for (const action of ["profile", "connect", "session"]) {
    await expect(send(action)).rejects.toBeDefined();
  }
  const events = getLocalDiagnostics().map(({ event }) => event);
  expect(events).toHaveLength(5);
  expect(events.map(({ operation }) => operation)).toEqual(
    expect.arrayContaining([
      "panel_window_rdp.input",
      "panel_window_rdp_frame",
      "panel_window_rdp.profile",
      "panel_window_rdp.connect",
      "panel_window_rdp.session",
    ]),
  );
  for (const event of events) {
    expect(event.ipc).toMatchObject({
      panelKind: "rdp",
      generation: 7,
      durationMs: expect.any(Number),
    });
    if (event.ipc?.command === "panel_window_rdp")
      expect(event.ipc.action).toBe(event.operation.split(".")[1]);
  }
  expect(JSON.stringify(events)).not.toContain("private-");
  invoke.mockResolvedValue(null);
  await send("input");
  await send("session");
  await frame();
});
it("retains panel action, kind, generation and duration without request data", async () => {
  const error = { code: "validation", message: "view state limit" };
  invoke.mockRejectedValue(error);
  await expect(
    diagnosticInvoke("panel_window_control", {
      document: "secret-document",
      request: {
        action: "checkpoint",
        lease: { panelId: "editor-view:private-id", windowId: "main", generation: 7 },
        state: { path: "/private/file", content: "private-content" },
      },
    }),
  ).rejects.toBe(error);
  const event = getLocalDiagnostics()[0]!.event;
  expect(event).toMatchObject({
    operation: "panel_window_control.checkpoint",
    message: "view state limit",
    ipc: {
      command: "panel_window_control",
      action: "checkpoint",
      panelKind: "editor-view",
      generation: 7,
      durationMs: expect.any(Number),
    },
  });
  expect(JSON.stringify(event)).not.toMatch(
    /secret-document|private-id|private\/file|private-content/,
  );
});
it("defers expected staged read rejection to the reader, but logs other expired transfer operations", async () => {
  const error = { code: "validation", message: "transfer expired" };
  invoke.mockRejectedValue(error);
  await expect(
    diagnosticInvoke("panel_window_control", { request: { action: "stagedModel", id: "opaque" } }),
  ).rejects.toBe(error);
  expect(getLocalDiagnostics()).toHaveLength(0);
  await expect(
    diagnosticInvoke("panel_window_control", { request: { action: "acknowledge", id: "opaque" } }),
  ).rejects.toBe(error);
  expect(getLocalDiagnostics()[0]!.event).toMatchObject({
    operation: "panel_window_control.acknowledge",
    message: "transfer expired",
  });
});
it("identifies a plugin command without serializing its input or runtime identity", async () => {
  invoke.mockRejectedValue({ code: "validation", message: "plugin.api.invalidParams" });
  await expect(
    diagnosticInvoke("plugin_run", {
      command: "highlight",
      input: { source: "private source" },
      runtimeId: "private-runtime",
    }),
  ).rejects.toBeDefined();
  expect(getLocalDiagnostics()[0]!.event).toMatchObject({
    operation: "plugin_run.highlight",
    message: "plugin.api.invalidParams",
  });
  expect(JSON.stringify(getLocalDiagnostics())).not.toMatch(/private source|private-runtime/);
});

it("records plugin-view gateway actions without opaque targets or credentials", async () => {
  invoke.mockRejectedValue({ code: "validation", message: "transfer expired" });
  await expect(
    diagnosticInvoke("panel_window_plugin_view", {
      document: "private-document",
      request: {
        action: "describePreviewProvider",
        target: { kind: "staged", id: "private-offer" },
        params: { secret: "never-log" },
      },
    }),
  ).rejects.toBeDefined();
  expect(getLocalDiagnostics()[0]!.event).toMatchObject({
    operation: "panel_window_plugin_view.describePreviewProvider",
    ipc: { action: "describePreviewProvider" },
  });
  expect(JSON.stringify(getLocalDiagnostics())).not.toMatch(
    /private-document|private-offer|never-log/,
  );
});
