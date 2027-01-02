import { afterEach, expect, it, vi } from "vitest";
vi.mock("@/lib/api/ipc", () => ({ events: { onSshClosed: vi.fn().mockResolvedValue(vi.fn()) } }));
import { createTerminalViewBinding } from "@/features/terminal/runtime/terminalViewBinding";
import { terminalPreferenceProjection } from "@/features/terminal/runtime/terminalViewServices";
import {
  registerTerminalCheckpoint,
  beginTerminalHandoff,
  restoreTerminalCheckpoints,
  takeTerminalCheckpoint,
} from "@/features/terminal/runtime/terminalCheckpoint";
import {
  encodeTerminalCheckpoint,
  decodeTerminalCheckpoint,
} from "@/features/terminal/runtime/terminalCheckpointCodec";
import { terminalCheckpointFixture } from "../../../fixtures/terminalCheckpoint";
import { createPanelViewState } from "@/lib/panels/state/viewState";
import { useWindowViews, type WindowViewRecord } from "@/lib/panels/native/windowViews";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import type { TerminalWindowModel } from "@/features/terminal/runtime/terminalWindowModel";
const dispose: Array<() => void> = [];
afterEach(() => {
  for (const stop of dispose.splice(0).reverse()) stop();
  useWindowViews.setState({ entries: new Map() });
  restoreTerminalCheckpoints({});
});
function fixture(staged = false, restored = false) {
  const id = "terminal:s1";
  const lease = { panelId: id, windowId: "target", generation: 2 };
  const controller = createPanelViewState(
    restored
      ? {
          version: 1,
          fields: { terminal: encodeTerminalCheckpoint(terminalCheckpointFixture(), "panel") },
        }
      : undefined,
  );
  const record: WindowViewRecord = {
    panelId: id,
    key: "same-tree",
    controller,
    staged,
    lease: staged ? undefined : lease,
  };
  useWindowViews.setState({ entries: new Map([[id, record]]) });
  usePanelWindows.setState({
    available: true,
    windowId: "target",
    snapshot: { windows: [], panels: staged ? [] : [lease], transfers: [] },
  });
  const client = {
    windowId: "target",
    terminals: {
      attach: vi.fn().mockResolvedValue(vi.fn()),
      detach: vi.fn().mockResolvedValue(7),
      paste: vi.fn().mockResolvedValue({ kind: "text", value: "hello" }),
      write: vi.fn().mockResolvedValue(undefined),
      resize: vi.fn().mockResolvedValue(undefined),
    },
    action: vi.fn().mockResolvedValue(null),
  } as unknown as PanelWindowClient;
  const model: TerminalWindowModel = {
    appearance: {} as TerminalWindowModel["appearance"],
    language: "en-us",
    platform: "macos",
    terminal: {
      session: {
        id: "s1",
        hostId: "h1",
        title: "QA",
        address: "host:22",
        cols: 80,
        rows: 24,
        connectedAt: 0,
      },
      closed: false,
      disconnecting: false,
      providerSelected: false,
      preferences: terminalPreferenceProjection(DEFAULT_SETTINGS),
    },
  };
  const binding = createTerminalViewBinding(client, record, model);
  binding.mount();
  binding.activate(staged ? undefined : lease);
  dispose.push(
    () => controller.dispose(),
    () => binding.dispose(),
  );
  const participant = {
    snapshot: vi.fn().mockResolvedValue(terminalCheckpointFixture()),
    prepare: vi.fn().mockResolvedValue(terminalCheckpointFixture()),
    resume: vi.fn().mockResolvedValue(undefined),
  };
  dispose.push(registerTerminalCheckpoint("s1", participant));
  return { id, lease, controller, record, client, model, binding, participant };
}
it("keeps staged attach pending until the exact destination lease is promoted", async () => {
  const f = fixture(true);
  const data = vi.fn();
  await f.binding.services.events.onSshData(data);
  const attaching = f.binding.services.io.sshAttach("s1");
  await Promise.resolve();
  expect(f.client.terminals.attach).not.toHaveBeenCalled();
  await expect(f.binding.services.io.sshWrite("s1", "bytes")).rejects.toThrow("staleOwner");
  useWindowViews.setState({
    entries: new Map([[f.id, { ...f.record, staged: false, lease: f.lease }]]),
  });
  f.binding.activate(f.lease);
  await attaching;
  expect(f.client.terminals.detach).toHaveBeenCalledWith(f.lease);
  expect(f.client.terminals.attach).toHaveBeenCalledWith(f.lease, expect.any(Function));
  vi.mocked(f.client.terminals.attach).mock.calls[0]![1]({ sequence: 8, data: "YWJj" });
  expect(data).toHaveBeenCalledWith({ sessionId: "s1", sequence: 8, data: "YWJj" });
});
it("rejects a wrong session selector and a retired renderer before any effect", async () => {
  const f = fixture();
  await expect(f.binding.services.io.sshWrite("another", "bytes")).rejects.toThrow("staleOwner");
  useWindowViews.setState({ entries: new Map([[f.id, { ...f.record, key: "replacement" }]]) });
  await expect(f.binding.services.io.sshWrite("s1", "bytes")).rejects.toThrow("staleOwner");
  expect(f.client.terminals.write).not.toHaveBeenCalled();
});
it("lets accepted input drain during local move capture while keeping resize frozen", async () => {
  const f = fixture();
  useWindowViews.setState({ entries: new Map([[f.id, { ...f.record, moving: true }]]) });
  await f.binding.services.io.sshWrite("s1", "queued bytes");
  expect(f.client.terminals.write).toHaveBeenCalledWith(f.lease, "queued bytes");
  await expect(f.binding.services.io.sshResize("s1", 80, 24)).rejects.toThrow("staleOwner");
  expect(f.client.terminals.resize).not.toHaveBeenCalled();
});
it("restores a real lossless checkpoint before acknowledging parser readiness", async () => {
  const f = fixture(true, true);
  expect(f.binding.services.checkpoints.take("s1")).toEqual(terminalCheckpointFixture());
  const ready = vi.fn();
  const waiting = f.controller.waitReady(new AbortController().signal).then(ready);
  await Promise.resolve();
  expect(ready).not.toHaveBeenCalled();
  f.binding.services.rendered?.();
  await waiting;
  expect(ready).toHaveBeenCalledOnce();
  expect(f.client.terminals.attach).not.toHaveBeenCalled();
});
it("restores the final background checkpoint ahead of an older periodic panel snapshot", () => {
  const latest = { ...terminalCheckpointFixture(), sequence: 18, data: "latest screen" };
  restoreTerminalCheckpoints({ s1: latest });
  const f = fixture(false, true);
  expect(f.binding.services.checkpoints.take("s1")).toEqual(latest);
  expect(takeTerminalCheckpoint("s1")).toBeUndefined();
});
it("ordinary checkpoints save the live parser without freezing input or detaching the stream", async () => {
  const f = fixture();
  const captured = await f.controller.captureAsync(undefined, { intent: "checkpoint" });
  expect(decodeTerminalCheckpoint(captured.fields.terminal, "panel")).toEqual(
    terminalCheckpointFixture(),
  );
  expect(f.participant.snapshot).toHaveBeenCalledOnce();
  expect(f.participant.prepare).not.toHaveBeenCalled();
  expect(f.participant.resume).not.toHaveBeenCalled();
  expect(f.client.terminals.detach).not.toHaveBeenCalled();
  await f.binding.services.io.sshWrite("s1", "bytes");
  expect(f.client.terminals.write).toHaveBeenCalledWith(f.lease, "bytes");
  const next = await beginTerminalHandoff(["s1"]);
  await next.rollback();
});
it("a cancelled move rolls back the source, while native commit never reattaches it", async () => {
  const f = fixture();
  const moving = { ...f.record, moving: true };
  useWindowViews.setState({ entries: new Map([[f.id, moving]]) });
  await f.controller.captureAsync(undefined, { intent: "move" });
  expect(f.participant.resume).not.toHaveBeenCalled();
  useWindowViews.setState({ entries: new Map([[f.id, { ...f.record, moving: false }]]) });
  await vi.waitFor(() => expect(f.participant.resume).toHaveBeenCalledOnce());
  for (let i = 0; i < 15; i++) await Promise.resolve();
  useWindowViews.setState({ entries: new Map([[f.id, moving]]) });
  await f.controller.captureAsync(undefined, { intent: "move" });
  usePanelWindows.setState({
    snapshot: {
      windows: [],
      panels: [{ ...f.lease, windowId: "main", generation: 3 }],
      transfers: [],
    },
  });
  useWindowViews.setState({ entries: new Map() });
  await Promise.resolve();
  expect(f.participant.resume).toHaveBeenCalledOnce();
});
it("relays only closed terminal actions without a caller-chosen host or session", async () => {
  const f = fixture();
  await f.binding.services.updateFont("plex-mono");
  expect(f.client.action).toHaveBeenCalledWith(f.lease, {
    kind: "terminal",
    command: { operation: "font", font: "plex-mono" },
  });
  await f.binding.services.recordCommand("forged-host", "echo hello");
  expect(f.client.action).toHaveBeenLastCalledWith(f.lease, {
    kind: "terminal",
    command: { operation: "recordCommand", command: "echo hello" },
  });
});

it("reads suggestions through the current lease without forwarding host or limit selectors", async () => {
  const f = fixture();
  const read = f.binding.services.suggestionHistory.read;
  await expect(read("other")).rejects.toThrow("staleOwner");
  expect(f.client.action).not.toHaveBeenCalled();
  vi.mocked(f.client.action).mockResolvedValueOnce({
    hostId: "h1",
    commands: ["git checkout demo"],
  });
  await expect(read("h1")).resolves.toEqual(["git checkout demo"]);
  expect(f.client.action).toHaveBeenCalledWith(f.lease, {
    kind: "terminal",
    command: { operation: "suggestionHistory" },
  });
  vi.mocked(f.client.action).mockResolvedValueOnce({ hostId: "other", commands: ["other"] });
  await expect(read("h1")).resolves.toEqual([]);
  const pending = read("h1");
  useWindowViews.setState({ entries: new Map() });
  await expect(pending).rejects.toThrow("staleOwner");
});

it("admits clipboard paste only on the current PTY and discards a stale result", async () => {
  const { binding, client, lease, id, record } = fixture();
  const paste = binding.services.io.clipboardPasteTerminal;
  await expect(paste("s2")).rejects.toThrow("staleOwner");
  expect(client.terminals.paste).not.toHaveBeenCalled();
  const pending = paste("s1");
  expect(client.terminals.paste).toHaveBeenCalledExactlyOnceWith(lease);
  useWindowViews.setState({
    entries: new Map([[id, { ...record, lease: { ...lease, generation: 3 } }]]),
  });
  await expect(pending).rejects.toThrow("staleOwner");
  expect(client.action).not.toHaveBeenCalled();
});
