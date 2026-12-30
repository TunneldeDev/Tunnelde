import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const helper = fileURLToPath(new URL("./terminal-peer.py", import.meta.url));
const run = promisify(execFile);
const seconds = 330;

async function until(check, message) {
  const deadline = Date.now() + 15000;
  do {
    if (await check()) return;
    await pause(200);
  } while (Date.now() < deadline);
  assert.fail(message);
}

export function checkTerminalEvidence({ window, before, after, events, close }) {
  assert(window.restored && window.minimizedSeconds >= seconds, "Incomplete minimize/restore");
  assert(before && before === after, "The original terminal session did not survive");
  const count = (name) => events.filter((event) => event.name === name).length;
  assert.equal(count("shell"), 1, "Expected exactly one interactive shell");
  assert.equal(count("idle-timeout"), 0, "The SSH server expired the idle transport");
  const first = events.findIndex((event) => event.name === "echo");
  const last = events.findLastIndex((event) => event.name === "echo");
  assert(
    first > -1 && events.slice(first + 1, last).some((event) => event.name === "keepalive"),
    "No SSH keepalive between input echoes",
  );
  assert.equal(count("ctrl-w"), 0, "Ctrl+W reached the shell");
  assert.equal(count("closed"), 1, "SSH shell did not close");
  assert.deepEqual(close, { tabs: 0, sessions: 0 }, "Tab or session still open after Ctrl+W");
}

// Seed the disposable host before the normal installer restart. Its credential
// travels only through the child's private pipe and the target's sign-in form.
export async function prepareTerminalCheck(desktop) {
  assert.equal(process.platform, "win32");
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  const env = { ...process.env };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const peer = spawn("python", ["-u", helper], {
    windowsHide: true,
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let fixture;
  let failure;
  const events = [];
  const lines = createInterface({ input: peer.stdout });
  peer.on("error", (error) => {
    failure = error;
  });
  lines.on("line", (line) => {
    try {
      const row = JSON.parse(line);
      if (!fixture) fixture = row;
      else events.push({ name: row.name, t: row.t, idle: row.idle, length: row.length });
    } catch {
      failure = new Error("Invalid SSH fixture output");
    }
  });
  const stop = () => {
    lines.close();
    if (peer.exitCode === null) peer.kill();
  };
  try {
    await until(
      () => fixture || failure || peer.exitCode !== null,
      "SSH fixture startup timed out",
    );
    if (failure) throw failure;
    assert(fixture?.fingerprint && fixture.password && Number.isInteger(fixture.port));
    const { id } = await desktop.invoke("host_create", {
      input: {
        name: "Windows terminal QA",
        host: "127.0.0.1",
        port: fixture.port,
        username: "fixture",
        authMethod: "password",
        tags: [],
      },
    });
    await desktop.invoke("settings_update", {
      patch: { hostDirectConnect: false, hostActivation: "terminal", terminalRenderer: "dom" },
    });
    return {
      stop,
      async verify() {
        const result = { events };
        desktop.report.terminal = result;
        await checkInstalledTerminal(desktop, id, fixture, env, result);
        if (failure) throw failure;
        checkTerminalEvidence(result);
        desktop.report.checks.push(
          "The same SSH shell echoed input after restore and focused Ctrl+W closed the tab without reaching the shell",
        );
      },
    };
  } catch (error) {
    stop();
    throw error;
  }
}

async function checkInstalledTerminal(desktop, hostId, fixture, env, result) {
  const { page } = desktop;
  const { fingerprint } = await desktop.invoke("ssh_probe", { hostId });
  assert.equal(fingerprint, fixture.fingerprint);
  await desktop.invoke("ssh_trust", { hostId, fingerprint });
  const sessions = () => desktop.invoke("ssh_sessions");
  assert.deepEqual(await sessions(), []);
  await page.locator(`[data-host-id="${hostId}"]`).click();
  const remember = page.locator('.connect__remember [role="switch"]');
  if ((await remember.getAttribute("aria-checked")) === "true") await remember.click();
  assert.equal(await remember.getAttribute("aria-checked"), "false");
  const password = page.locator("#connect-password");
  await password.fill(fixture.password).catch(() => assert.fail("Unable to fill test credential"));
  await page.locator('[role="dialog"] .td-btn--primary').click();

  const input = page.locator(".terminal-page .xterm-helper-textarea");
  const tab = page.locator('[role="tab"][data-tab-id^="terminal:"]');
  const screen = page.locator(".terminal-page .xterm-rows");
  const snapshot = async () => {
    const live = await sessions();
    assert.equal(live.length, 1);
    assert.equal(live[0].hostId, hostId);
    assert.equal(await tab.getAttribute("data-tab-id"), `terminal:${live[0].id}`);
    assert.equal(await tab.getAttribute("aria-selected"), "true");
    return live[0].id;
  };
  const focus = async () => {
    await input.focus();
    assert(await input.evaluate((element) => element === element.ownerDocument.activeElement));
  };
  const echo = async (marker) => {
    await focus();
    await page.keyboard.type(marker);
    await until(
      async () => (await screen.textContent()).includes(marker),
      "Missing terminal echo: " + marker,
    );
  };
  await screen.waitFor({ state: "visible" });
  await until(async () => (await screen.textContent()).includes("READY"), "Missing shell prompt");
  await echo("BEFORE");
  result.before = await snapshot();
  console.log("Monitoring minimized terminal for", seconds, "seconds");
  await desktop.invoke("plugin:window|minimize", { label: "main" });
  const { stdout } = await run("python", [helper, String(desktop.child.pid), String(seconds)], {
    windowsHide: true,
    env,
    timeout: (seconds + 25) * 1000,
  });
  result.window = JSON.parse(stdout);
  await page.bringToFront();
  result.after = await snapshot();
  await echo("AFTER");
  await page.screenshot({ path: join(desktop.root, "evidence", "terminal-restored.png") });
  await focus();
  await page.keyboard.press("Control+w");
  await until(async () => {
    result.close = { tabs: await tab.count(), sessions: (await sessions()).length };
    assert(!result.events.some((event) => event.name === "ctrl-w"), "Ctrl+W reached the shell");
    return (
      result.close.tabs === 0 &&
      result.close.sessions === 0 &&
      result.events.some((event) => event.name === "closed")
    );
  }, "Focused Ctrl+W did not close the tab and its SSH session");
}
