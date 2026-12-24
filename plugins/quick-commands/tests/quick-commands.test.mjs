import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { URL } from "node:url";
import {
  isCommandList,
  normalizeTerminalTabId,
  readTargetSnapshot,
  terminalWriteData,
  terminalTargets,
} from "../ui/index.mjs";

const command = {
  id: "disk-space",
  name: "Check disk space",
  command: "df -h",
  description: "Show mounted filesystem usage",
};

function session(id, title = id) {
  return {
    id,
    hostId: `host-${id}`,
    title,
    address: `${id}.example.test`,
    cols: 120,
    rows: 40,
    connectedAt: 1,
  };
}

test("validates bounded, unique and storage-sized persisted commands", () => {
  assert.equal(isCommandList([]), true);
  assert.equal(isCommandList([command]), true);
  assert.equal(isCommandList([{ ...command, id: "other" }]), true);
  assert.equal(isCommandList([{ ...command, id: "disk-space\0copy" }]), false);
  assert.equal(isCommandList([{ ...command, extra: "unrecognized" }]), false);
  assert.equal(isCommandList([{ ...command, command: " echo unsafe\0" }]), false);
  assert.equal(
    isCommandList([command, { ...command, id: "other", name: "CHECK DISK SPACE" }]),
    false,
  );
  assert.equal(
    isCommandList(Array.from({ length: 129 }, (_, index) => ({ ...command, id: `id-${index}` }))),
    false,
  );
  assert.equal(
    isCommandList(
      Array.from({ length: 32 }, (_, index) => ({
        ...command,
        id: `unicode-${index}`,
        name: `Unicode ${index}`,
        command: "界".repeat(8000),
      })),
    ),
    false,
  );
});

test("normalizes only terminal tab identifiers", () => {
  assert.equal(normalizeTerminalTabId("terminal:ssh-1"), "ssh-1");
  assert.equal(normalizeTerminalTabId("terminal:"), null);
  assert.equal(normalizeTerminalTabId("sftp:ssh-1"), null);
  assert.equal(normalizeTerminalTabId(null), null);
});

test("keeps insert text separate from the Run Enter suffix", () => {
  assert.equal(terminalWriteData("insert", "echo ready"), "echo ready");
  assert.equal(terminalWriteData("run", "echo ready"), "echo ready\r");
  assert.throws(() => terminalWriteData("unknown", "echo ready"), /Unknown terminal action/);
});

test("lists only live SSH terminals and orders active targets first", () => {
  const workspace = {
    tabs: [
      { id: "terminal:second", kind: "terminal" },
      { id: "files:second", kind: "files" },
      { id: "terminal:missing", kind: "terminal" },
      { id: "terminal:first", kind: "terminal" },
      { id: "terminal:second", kind: "terminal" },
    ],
    panes: [{ id: "pane-1", tabIds: ["terminal:second"], activeId: "terminal:second" }],
    activeId: null,
    activePaneId: "pane-1",
    layout: { kind: "pane", paneId: "pane-1" },
  };

  assert.deepEqual(
    terminalTargets(workspace, [
      session("first", "First"),
      session("second", "Second"),
      session("unused"),
    ]),
    [
      {
        id: "second",
        tabId: "terminal:second",
        title: "Second",
        address: "second.example.test",
        isActive: true,
      },
      {
        id: "first",
        tabId: "terminal:first",
        title: "First",
        address: "first.example.test",
        isActive: false,
      },
    ],
  );
});

test("uses the global active tab when panes do not identify it", () => {
  const workspace = {
    tabs: [
      { id: "terminal:first", kind: "terminal" },
      { id: "terminal:second", kind: "terminal" },
    ],
    panes: [{ id: "pane-1", tabIds: ["terminal:first", "terminal:second"], activeId: null }],
    activeId: "terminal:second",
  };
  const targets = terminalTargets(workspace, [session("first"), session("second")]);
  assert.equal(targets.find((item) => item.id === "second")?.isActive, true);
  assert.equal(targets.find((item) => item.id === "first")?.isActive, false);
});

test("rejects malformed host result shapes", () => {
  assert.throws(() => terminalTargets({ tabs: [], panes: [] }, null), /valid SSH session list/);
  assert.throws(() => terminalTargets({ tabs: [] }, []), /valid workspace snapshot/);
});

test("reads workspace and sessions together before deriving targets", async () => {
  const signal = { aborted: false };
  const calls = [];
  const targets = await readTargetSnapshot(
    {
      call(method, params, options) {
        calls.push({ method, params, signal: options.signal });
        return Promise.resolve(
          method === "workspace.snapshot"
            ? {
                tabs: [{ id: "terminal:ssh-1", kind: "terminal" }],
                panes: [{ activeId: "terminal:ssh-1" }],
                activeId: "terminal:ssh-1",
              }
            : [session("ssh-1", "Production")],
        );
      },
    },
    signal,
  );
  assert.deepEqual(calls.map(({ method }) => method).sort(), [
    "sessions.list",
    "workspace.snapshot",
  ]);
  assert.equal(
    calls.every(({ signal: callSignal }) => callSignal === signal),
    true,
  );
  assert.equal(targets[0]?.id, "ssh-1");
  assert.equal(targets[0]?.isActive, true);
});

test("ships an installable sidebar manifest with its entry assets", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../tunnelde-plugin.json", import.meta.url), "utf8"),
  );
  assert.equal(manifest.id, "quick-commands");
  assert.equal(manifest.runtime, "frontend");
  assert.equal(manifest.frontend.entry, "ui/index.mjs");
  assert.equal(manifest.views[0].location, "sidebar");
  assert.deepEqual(manifest.permissions, [
    "ui.trusted",
    "sessions.read",
    "workspace.read",
    "ssh.exec",
  ]);
  await readFile(new URL("../ui/index.mjs", import.meta.url));
  await readFile(new URL("../ui/index.css", import.meta.url));
  await readFile(new URL("../ui/model.mjs", import.meta.url));
  await readFile(new URL("../ui/QuickCommands.mjs", import.meta.url));
  await readFile(new URL("../ui/render.mjs", import.meta.url));
  await readFile(new URL("../ui/translations.mjs", import.meta.url));
});
