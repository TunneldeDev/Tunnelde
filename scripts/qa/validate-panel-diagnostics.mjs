#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SENSITIVE_KEY = /(token|document|permission|credential|secret|password|apikey|sessionid|hostid)/i;
const SHA = /^[0-9a-f]{40}$/;

const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value, maximum = 512) =>
  typeof value === "string" && value.length > 0 && value.length <= maximum && !value.includes("\0");
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const positive = (value) => finite(value) && value > 0;
const integer = (value) => Number.isSafeInteger(value) && value >= 0;

function fail(path, message) {
  throw new Error(`${path}: ${message}`);
}

function assertObject(value, path) {
  if (!object(value)) fail(path, "must be an object");
  return value;
}

function assertArray(value, path, maximum) {
  if (!Array.isArray(value)) fail(path, "must be an array");
  if (value.length > maximum) fail(path, `must contain at most ${maximum} entries`);
  return value;
}

function assertText(value, path, maximum = 512) {
  if (!text(value, maximum)) fail(path, "must be a bounded non-empty string");
  return value;
}

function assertBoolean(value, path) {
  if (typeof value !== "boolean") fail(path, "must be a boolean");
}

function assertSensitiveKeys(value, path, seen = new Set()) {
  if (value === null || typeof value !== "object") return;
  if (seen.has(value)) fail(path, "must not contain cycles");
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertSensitiveKeys(entry, `${path}[${index}]`, seen));
  } else {
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) fail(`${path}.${key}`, "sensitive key is not allowed");
      assertSensitiveKeys(entry, `${path}.${key}`, seen);
    }
  }
  seen.delete(value);
}

function assertPoint(value, path) {
  const point = assertObject(value, path);
  if (!finite(point.x) || !finite(point.y)) fail(path, "x and y must be finite");
}

function assertSize(value, path) {
  const size = assertObject(value, path);
  if (!positive(size.width) || !positive(size.height)) fail(path, "width and height must be positive");
}

function assertMonitor(value, path) {
  const monitor = assertObject(value, path);
  assertPoint(monitor.position, `${path}.position`);
  assertSize(monitor.size, `${path}.size`);
  if (!positive(monitor.scaleFactor)) fail(`${path}.scaleFactor`, "must be positive");
}

function assertGeometry(value, path) {
  if (value === null) return;
  const geometry = assertObject(value, path);
  assertPoint(geometry.position, `${path}.position`);
  assertSize(geometry.size, `${path}.size`);
  if (!positive(geometry.scaleFactor)) fail(`${path}.scaleFactor`, "must be positive");
  assertBoolean(geometry.visible, `${path}.visible`);
  assertBoolean(geometry.minimized, `${path}.minimized`);
}

export function validateSnapshot(value) {
  const snapshot = assertObject(value, "snapshot");
  assertSensitiveKeys(snapshot, "snapshot");

  const build = assertObject(snapshot.build, "snapshot.build");
  assertText(build.version, "snapshot.build.version", 64);
  if (!SHA.test(build.sha)) fail("snapshot.build.sha", "must be a lowercase 40-character Git SHA");
  assertBoolean(build.dirty, "snapshot.build.dirty");
  assertText(snapshot.platform, "snapshot.platform", 32);
  assertText(snapshot.arch, "snapshot.arch", 32);

  const monitors = assertObject(snapshot.monitors, "snapshot.monitors");
  if (monitors.primary !== null) assertMonitor(monitors.primary, "snapshot.monitors.primary");
  const available = assertArray(monitors.available, "snapshot.monitors.available", 16);
  if (available.length === 0) fail("snapshot.monitors.available", "must contain at least one monitor");
  available.forEach((monitor, index) =>
    assertMonitor(monitor, `snapshot.monitors.available[${index}]`),
  );

  const focusOrder = assertArray(snapshot.focusOrder, "snapshot.focusOrder", 64);
  const focus = new Set();
  focusOrder.forEach((id, index) => {
    assertText(id, `snapshot.focusOrder[${index}]`, 128);
    if (focus.has(id)) fail(`snapshot.focusOrder[${index}]`, "must be unique");
    focus.add(id);
  });

  const windows = assertArray(snapshot.windows, "snapshot.windows", 64);
  windows.forEach((value, index) => {
    const path = `snapshot.windows[${index}]`;
    const window = assertObject(value, path);
    assertText(window.id, `${path}.id`, 128);
    assertBoolean(window.ready, `${path}.ready`);
    assertBoolean(window.closing, `${path}.closing`);
    assertGeometry(window.geometry, `${path}.geometry`);
  });

  const panels = assertArray(snapshot.panels, "snapshot.panels", 256);
  panels.forEach((value, index) => {
    const path = `snapshot.panels[${index}]`;
    const panel = assertObject(value, path);
    assertText(panel.panelId, `${path}.panelId`, 512);
    assertText(panel.windowId, `${path}.windowId`, 128);
    if (!integer(panel.generation)) fail(`${path}.generation`, "must be a non-negative integer");
  });

  const moves = assertArray(snapshot.moves, "snapshot.moves", 64);
  moves.forEach((value, index) => {
    const path = `snapshot.moves[${index}]`;
    const move = assertObject(value, path);
    assertText(move.moveId, `${path}.moveId`, 128);
    if (move.offerId !== null) assertText(move.offerId, `${path}.offerId`, 128);
    assertText(move.panelId, `${path}.panelId`, 512);
    assertText(move.sourceWindow, `${path}.sourceWindow`, 128);
    assertText(move.targetWindow, `${path}.targetWindow`, 128);
    if (!integer(move.generation)) fail(`${path}.generation`, "must be a non-negative integer");
    assertBoolean(move.claimed, `${path}.claimed`);
  });

  const drags = assertArray(snapshot.drags, "snapshot.drags", 64);
  drags.forEach((value, index) => {
    const path = `snapshot.drags[${index}]`;
    const drag = assertObject(value, path);
    assertText(drag.dragTraceId, `${path}.dragTraceId`, 128);
    assertText(drag.panelId, `${path}.panelId`, 512);
    assertText(drag.sourceWindow, `${path}.sourceWindow`, 128);
    if (!integer(drag.generation)) fail(`${path}.generation`, "must be a non-negative integer");
    if (!integer(drag.expiresInMs)) fail(`${path}.expiresInMs`, "must be a non-negative integer");
  });

  return {
    build: `${build.version}@${build.sha.slice(0, 12)}${build.dirty ? "+dirty" : ""}`,
    platform: `${snapshot.platform}/${snapshot.arch}`,
    monitors: available.length,
    scales: [...new Set(available.map((monitor) => monitor.scaleFactor))].sort((a, b) => a - b),
    windows: windows.length,
    panels: panels.length,
    moves: moves.length,
    drags: drags.length,
  };
}

function usage() {
  return "Usage: node scripts/qa/validate-panel-diagnostics.mjs <snapshot.json|->";
}

function main() {
  const file = process.argv[2];
  if (!file || file === "--help" || file === "-h") {
    console.log(usage());
    process.exitCode = file ? 0 : 2;
    return;
  }
  try {
    const raw = readFileSync(file === "-" ? 0 : file, "utf8");
    if (Buffer.byteLength(raw) > 1024 * 1024) throw new Error("snapshot exceeds 1 MiB");
    const summary = validateSnapshot(JSON.parse(raw));
    console.log("Panel diagnostics valid");
    console.log(`build: ${summary.build}`);
    console.log(`platform: ${summary.platform}`);
    console.log(`monitors: ${summary.monitors} (scales ${summary.scales.join(", ")})`);
    console.log(`windows: ${summary.windows}`);
    console.log(`panels: ${summary.panels}`);
    console.log(`pending moves: ${summary.moves}`);
    console.log(`active drags: ${summary.drags}`);
  } catch (error) {
    console.error(`Panel diagnostics invalid: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
