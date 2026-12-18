import { terminalCheckpointFixture } from "../../fixtures/terminalCheckpoint";
import { panelPresentation } from "@/store/workspace/panelPresentation";
import { SIDEBAR_VIEWS } from "@/lib/session/workspace/sidebarDock";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { useWorkspace } from "@/store/workspace";
import {
  useEditors,
  editorDocument,
  replaceEditorDocument,
  undoEditorEdit,
  restoreEditorHistory,
} from "@/store/editors";
import { useSsh } from "@/store/session/ssh";
import { useNavigation } from "@/store/workspace/navigation";
import { useDialogs } from "@/store/ui/dialogs";
import { useSettings } from "@/store/preferences/settings";
import { usePlugins } from "@/store/plugins";
import { useStorage } from "@/store/storage";
import { usePluginSecurity } from "@/store/plugins/pluginSecurity";
import { useMarketplace } from "@/store/plugins/marketplace";
import { useSettingsProfiles } from "@/store/preferences/settingsProfiles";
import { useTransferPanel } from "@/store/files/transferPanel";
import { useRestartPrompt } from "@/store/ui/restartPrompt";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { runBackgroundTask } from "@/lib/tasks/background";
import {
  decodeViewSnapshot,
  encodeViewSnapshot,
  restoreViewState,
  viewStateSnapshot,
} from "@/lib/session/workspace/viewState";

const mocks = vi.hoisted(() => ({
  snapshot: vi.fn(),
  suspend: vi.fn(),
  prepare: vi.fn(),
  resume: vi.fn(),
  restore: vi.fn(),
}));
vi.mock("@/lib/api/ipc", () => ({
  api: { mainWindowSnapshot: mocks.snapshot, mainWindowSuspend: mocks.suspend },
  isTauri: () => true,
  events: {},
}));
vi.mock("@/features/terminal/runtime/terminalCheckpoint", () => ({
  prepareTerminalCheckpoints: mocks.prepare,
  resumeTerminalCheckpoints: mocks.resume,
  restoreTerminalCheckpoints: mocks.restore,
}));

import { restoreBackgroundSnapshot, suspendBackgroundWindow } from "@/app/windows/backgroundWindow";

it("defers WebView teardown for hidden JavaScript work and suspends once it settles", async () => {
  let finish!: () => void;
  const result = runBackgroundTask(
    { title: "Hidden operation", visible: false },
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await suspendBackgroundWindow(71);
  expect(mocks.suspend).toHaveBeenCalledWith(71, null);
  expect(mocks.prepare).not.toHaveBeenCalled();
  finish();
  await result;
  await suspendBackgroundWindow(72);
  expect(mocks.prepare).toHaveBeenCalledOnce();
  expect(mocks.suspend.mock.calls.at(-1)?.[0]).toBe(72);
  expect(typeof mocks.suspend.mock.calls.at(-1)?.[1]).toBe("string");
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const view of SIDEBAR_VIEWS)
    panelPresentation(view).setState({ open: false, preferred: null, pinned: false, bounds: null });
  useRestartPrompt.setState({ open: false, observed: null });
  useTransferPanel.setState({ open: false, pinned: false, bounds: null });
  mocks.snapshot.mockResolvedValue(null);
  mocks.prepare.mockResolvedValue({ one: terminalCheckpointFixture() });
  mocks.resume.mockResolvedValue(undefined);
  mocks.suspend.mockResolvedValue(true);
  useWorkspace.setState({
    tabs: [{ id: "terminal:one", kind: "terminal", title: "SSH", hostId: "host", pinned: false }],
    panes: [{ id: "pane-1", tabIds: ["terminal:one"], activeId: "terminal:one", locked: true }],
    layout: { kind: "pane", paneId: "pane-1" },
    activeId: "terminal:one",
    activePaneId: "pane-1",
    split: null,
  });
  useSsh.setState({
    history: [],
    sessions: [
      {
        id: "one",
        hostId: "host",
        title: "SSH",
        address: "server:22",
        cols: 80,
        rows: 24,
        connectedAt: 1,
      },
    ],
    connectingHostIds: [],
    disconnectingSessionIds: [],
  });
  useEditors.setState({
    entries: {
      draft: {
        tabId: "draft",
        sessionId: "one",
        path: "/home/test/new.txt",
        name: "new.txt",
        content: "unsaved changes",
        baseline: "original",
        loading: false,
        saving: false,
        error: null,
      },
    },
  });
  useDialogs.setState({ dialog: { kind: "none" } });
  useSettings.setState({
    settings: { ...DEFAULT_SETTINGS, editorDraftRecovery: false },
    saving: false,
  });
  usePlugins.setState({
    outputs: { uuid: { text: "uuid result", error: false } },
    busyIds: [],
    reloading: false,
  });
  usePluginSecurity.setState({ busy: false, prompts: [] });
  useMarketplace.setState({ tasks: {} });
  useSettingsProfiles.setState({ busy: false });
  useStorage.setState({
    busy: false,
    draft: [{ category: "logs", target: "D:\\Logs", migrate: true }],
  });
  useNavigation.setState({
    sidebarVisible: false,
    activeSidebar: "hosts",
    visitedSidebars: ["hosts"],
    settingsSection: "terminal",
  });
  restoreViewState({ "chat:one": "unfinished message", collapsed: new Set(["hosts"]) });
});

describe("background window checkpoint", () => {
  it("preserves a deferred restart notice through WebView teardown and metadata reconciliation", async () => {
    const plan = { id: "same-plan", action: "apply" as const, restartRequested: false };
    useRestartPrompt.getState().observe(plan);
    useRestartPrompt.getState().close();
    const observed = useRestartPrompt.getState().observed;
    await suspendBackgroundWindow(74);
    const snapshot = mocks.suspend.mock.calls[0]![1] as string;
    useRestartPrompt.setState({ open: false, observed: null });
    mocks.snapshot.mockResolvedValue(snapshot);
    await restoreBackgroundSnapshot();
    expect(useRestartPrompt.getState().observed).toBe(observed);
    useRestartPrompt.getState().observe(plan);
    expect(useRestartPrompt.getState().open).toBe(false);
    useRestartPrompt.getState().observe({ ...plan, id: "new-plan" });
    expect(useRestartPrompt.getState().open).toBe(true);
  });

  it("preserves undo and redo across WebView recreation without writing editor history to disk", async () => {
    restoreEditorHistory();
    const document = editorDocument("draft")!;
    replaceEditorDocument(document, "formatted buffer");
    await suspendBackgroundWindow(73);
    const snapshot = mocks.suspend.mock.calls[0]![1] as string;
    restoreEditorHistory();
    useEditors.setState({ entries: {} });
    mocks.snapshot.mockResolvedValue(snapshot);
    await restoreBackgroundSnapshot();
    expect(useEditors.getState().entries.draft?.content).toBe("formatted buffer");
    expect(undoEditorEdit("draft")).toBe(true);
    expect(useEditors.getState().entries.draft?.content).toBe(document.content);
    expect(undoEditorEdit("draft", true)).toBe(true);
    expect(useEditors.getState().entries.draft?.content).toBe("formatted buffer");
  });
  it("releases a WebView with a pinned nonmodal task list and restores its state", async () => {
    const panel = document.createElement("aside");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "false");
    document.body.append(panel);
    const bounds = { x: 120, y: 90, width: 500, height: 360 };
    useTransferPanel.setState({ open: true, pinned: true, bounds });
    try {
      await suspendBackgroundWindow(71);
      expect(mocks.suspend).toHaveBeenCalledWith(71, expect.any(String));
      const snapshot = mocks.suspend.mock.calls[0]![1] as string;
      useTransferPanel.setState({ open: false, pinned: false, bounds: null });
      mocks.snapshot.mockResolvedValue(snapshot);
      await restoreBackgroundSnapshot();
      expect(useTransferPanel.getState()).toMatchObject({ open: true, pinned: true, bounds });
    } finally {
      panel.remove();
    }
  });
  it("keeps drafts, pane locks, tool results and live sessions in memory across recreation", async () => {
    await suspendBackgroundWindow(1);
    expect(mocks.prepare).toHaveBeenCalledWith(["one"]);
    const encoded = mocks.suspend.mock.calls[0]![1] as string;
    expect(encoded).toContain("unsaved changes");
    useEditors.setState({ entries: {} });
    useWorkspace.setState({ tabs: [], panes: [] });
    usePlugins.setState({ outputs: {} });
    restoreViewState({});
    mocks.snapshot.mockResolvedValue(encoded);
    expect(await restoreBackgroundSnapshot()).toBe(true);
    expect(useEditors.getState().entries.draft?.content).toBe("unsaved changes");
    expect(useEditors.getState().entries.draft?.baseline).toBe("original");
    expect(useWorkspace.getState().panes[0]?.locked).toBe(true);
    expect(usePlugins.getState().outputs.uuid?.text).toBe("uuid result");
    expect(useNavigation.getState().settingsSection).toBe("terminal");
    expect(viewStateSnapshot().collapsed).toEqual(new Set(["hosts"]));
    expect(mocks.restore).toHaveBeenCalledWith({ one: terminalCheckpointFixture() });
    expect(mocks.resume).not.toHaveBeenCalled();
  });

  it("does not require a terminal page for file-management-only SSH connections", async () => {
    useWorkspace.setState({ tabs: [] });
    await suspendBackgroundWindow(2);
    expect(mocks.prepare).toHaveBeenCalledWith([]);
    expect(mocks.suspend).toHaveBeenCalledWith(2, expect.any(String));
  });

  it("defers while an editor save or dialog is active without detaching SSH", async () => {
    useEditors.setState({
      entries: { draft: { ...useEditors.getState().entries.draft!, saving: true } },
    });
    await suspendBackgroundWindow(3);
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.suspend).toHaveBeenCalledWith(3, null);
  });

  it("reconnects detached terminals when native suspension is cancelled or snapshot creation fails", async () => {
    mocks.suspend.mockResolvedValueOnce(false);
    await suspendBackgroundWindow(4);
    expect(mocks.resume).toHaveBeenCalledOnce();
    expect(mocks.suspend).toHaveBeenLastCalledWith(4, null);
    mocks.prepare.mockRejectedValueOnce(new Error("checkpoint busy"));
    await suspendBackgroundWindow(5);
    expect(mocks.resume).toHaveBeenCalledTimes(2);
    expect(mocks.suspend).toHaveBeenLastCalledWith(5, null);
  });

  it("serializes a single checkpoint and rechecks in-flight writes after terminal preparation", async () => {
    let finish!: (value: object) => void;
    mocks.prepare.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const preparing = suspendBackgroundWindow(6);
    await suspendBackgroundWindow(7);
    expect(mocks.prepare).toHaveBeenCalledOnce();
    useStorage.setState({ busy: true });
    finish({});
    await preparing;
    expect(mocks.suspend).toHaveBeenCalledWith(6, null);
    expect(mocks.suspend).not.toHaveBeenCalledWith(6, expect.any(String));
  });

  it("does not revive unsupported snapshots or overwrite stores on a normal startup", async () => {
    expect(await restoreBackgroundSnapshot()).toBe(false);
    expect(useEditors.getState().entries.draft?.content).toBe("unsaved changes");
    mocks.snapshot.mockResolvedValue(encodeViewSnapshot({ version: 2, workspace: { tabs: [] } }));
    await expect(restoreBackgroundSnapshot()).rejects.toThrow("window.invalidSnapshot");
    expect(
      decodeViewSnapshot(encodeViewSnapshot({ set: new Set(["a"]), map: new Map([["x", 3]]) })),
    ).toEqual({ set: new Set(["a"]), map: new Map([["x", 3]]) });
  });
});

it("retains session lifecycle history across in-memory WebView suspension", async () => {
  const session = useSsh.getState().sessions[0]!;
  useSsh.getState().acceptSession(session);
  useSsh.getState().forget(session.id, "closed");
  const history = useSsh.getState().history;
  await suspendBackgroundWindow(99);
  const snapshot = mocks.suspend.mock.calls[0]![1] as string;
  expect(decodeViewSnapshot<{ sessionHistory: unknown }>(snapshot).sessionHistory).toEqual(history);
  useSsh.setState({ sessions: [], history: [] });
  mocks.snapshot.mockResolvedValue(snapshot);
  await restoreBackgroundSnapshot();
  expect(useSsh.getState().history).toEqual(history);
  expect(useSsh.getState().sessions).toEqual([]);
});

it("restores generic panel geometry and presentation only from the live-process checkpoint", async () => {
  const state = { open: true, pinned: true, bounds: { x: 42, y: 50, width: 500, height: 420 } };
  panelPresentation("connections").setState(state);
  await suspendBackgroundWindow(81);
  const snapshot = mocks.suspend.mock.calls[0]![1] as string;
  const decoded = decodeViewSnapshot<{ panelPresentations: Record<string, unknown> }>(snapshot);
  expect(decoded.panelPresentations.connections).toEqual(state);
  panelPresentation("connections").setState({ open: false, pinned: false, bounds: null });
  mocks.snapshot.mockResolvedValue(snapshot);
  await restoreBackgroundSnapshot();
  expect(panelPresentation("connections").getState()).toMatchObject(state);
  decoded.panelPresentations.connections = { open: "yes", pinned: true, bounds: { x: 0 } };
  panelPresentation("connections").setState({ open: false });
  mocks.snapshot.mockResolvedValue(encodeViewSnapshot(decoded));
  await restoreBackgroundSnapshot();
  expect(panelPresentation("connections").getState().open).toBe(false);
});

it("restores nullable terminal internals before touching writable stores and rejects a malformed terminal batch", async () => {
  await suspendBackgroundWindow(82);
  const saved = mocks.suspend.mock.calls.at(-1)![1] as string;
  const snapshot = decodeViewSnapshot<{
    version: number;
    terminals: { one: { state: { charset: { charset: null } } } };
  }>(saved);
  expect(snapshot.version).toBe(2);
  expect(snapshot.terminals.one.state.charset.charset).toBeNull();
  Reflect.deleteProperty(snapshot.terminals.one.state, "buffers");
  mocks.snapshot.mockResolvedValue(encodeViewSnapshot(snapshot));
  mocks.restore.mockClear();
  useNavigation.setState({ settingsSection: "terminal" });
  await expect(restoreBackgroundSnapshot()).rejects.toThrow("terminal.checkpointBusy");
  expect(mocks.restore).not.toHaveBeenCalled();
  expect(useNavigation.getState().settingsSection).toBe("terminal");
});

it("still accepts in-memory v1 checkpoints from an older live document", async () => {
  await suspendBackgroundWindow(83);
  const saved = mocks.suspend.mock.calls.at(-1)![1] as string;
  const snapshot = decodeViewSnapshot<{ version: number; terminals: unknown }>(saved);
  snapshot.version = 1;
  snapshot.terminals = { one: { sequence: 7, data: "legacy screen" } };
  mocks.snapshot.mockResolvedValue(encodeViewSnapshot(snapshot));
  mocks.restore.mockClear();
  expect(await restoreBackgroundSnapshot()).toBe(true);
  expect(mocks.restore).toHaveBeenCalledWith({ one: { sequence: 7, data: "legacy screen" } });
});
