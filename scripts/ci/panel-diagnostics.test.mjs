import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { validateSnapshot } from "../qa/validate-panel-diagnostics.mjs";

const valid = {
  build: { version: "2.10.0", sha: "a".repeat(40), dirty: false },
  platform: "windows",
  arch: "x86_64",
  focusOrder: ["main", "panel-one"],
  monitors: {
    primary: {
      position: { x: 0, y: 0 },
      size: { width: 1920, height: 1080 },
      scaleFactor: 1,
    },
    available: [
      {
        position: { x: -2560, y: -200 },
        size: { width: 2560, height: 1440 },
        scaleFactor: 2,
      },
      {
        position: { x: 0, y: 0 },
        size: { width: 1920, height: 1080 },
        scaleFactor: 1,
      },
    ],
  },
  windows: [
    {
      id: "main",
      ready: true,
      closing: false,
      geometry: {
        position: { x: -1200, y: -100 },
        size: { width: 900, height: 700 },
        scaleFactor: 2,
        visible: true,
        minimized: false,
      },
    },
  ],
  panels: [{ panelId: "plugin:sample:files", windowId: "main", generation: 4 }],
  moves: [
    {
      moveId: "move",
      offerId: "offer",
      panelId: "plugin:sample:files",
      sourceWindow: "main",
      targetWindow: "panel-one",
      generation: 4,
      claimed: true,
    },
  ],
  drags: [
    {
      dragTraceId: "trace",
      panelId: "plugin:sample:files",
      sourceWindow: "main",
      generation: 4,
      expiresInMs: 12000,
    },
  ],
};

test("accepts a complete negative-coordinate mixed-DPI snapshot", () => {
  assert.deepEqual(validateSnapshot(valid), {
    build: `2.10.0@${"a".repeat(12)}`,
    platform: "windows/x86_64",
    monitors: 2,
    scales: [1, 2],
    windows: 1,
    panels: 1,
    moves: 1,
    drags: 1,
  });
});

test("rejects sensitive fields, invalid SHA and non-positive scales", () => {
  assert.throws(
    () => validateSnapshot({ ...valid, panels: [{ ...valid.panels[0], sessionId: "secret" }] }),
    /sensitive key/,
  );
  assert.throws(
    () => validateSnapshot({ ...valid, build: { ...valid.build, sha: "abc" } }),
    /40-character Git SHA/,
  );
  assert.throws(
    () =>
      validateSnapshot({
        ...valid,
        monitors: {
          ...valid.monitors,
          available: [{ ...valid.monitors.available[0], scaleFactor: 0 }],
        },
      }),
    /scaleFactor: must be positive/,
  );
});

test("CLI reports a human-readable valid summary", () => {
  const root = mkdtempSync(join(tmpdir(), "tunnelde-panel-diagnostics-"));
  try {
    const file = join(root, "snapshot.json");
    writeFileSync(file, JSON.stringify(valid));
    const output = execFileSync(
      process.execPath,
      ["scripts/qa/validate-panel-diagnostics.mjs", file],
      { encoding: "utf8" },
    );
    assert.match(output, /Panel diagnostics valid/);
    assert.match(output, /monitors: 2 \(scales 1, 2\)/);
    assert.match(output, /platform: windows\/x86_64/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
