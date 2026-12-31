import assert from "node:assert/strict";
import test from "node:test";
import { checkTerminalEvidence, prepareTerminalCheck } from "./terminal.mjs";

function evidence() {
  return {
    before: "original",
    after: "original",
    close: { tabs: 0, sessions: 0 },
    window: { restored: true, minimizedSeconds: 330.1 },
    events: ["shell", "echo", "keepalive", "echo", "closed"].map((name) => ({ name })),
  };
}

test("accepts one retained SSH shell and rejects a replacement after restore", () => {
  checkTerminalEvidence(evidence());
  assert.throws(() => checkTerminalEvidence({ ...evidence(), after: "other" }), /original/);
  const secondShell = evidence();
  secondShell.events.push({ name: "shell" });
  assert.throws(() => checkTerminalEvidence(secondShell), /one interactive shell/);
});

test("rejects early restore, an idle cutoff, a leaked Ctrl+W, and missing peer evidence", () => {
  for (const window of [
    { restored: true, minimizedSeconds: 10 },
    { restored: false, minimizedSeconds: 345 },
  ])
    assert.throws(() => checkTerminalEvidence({ ...evidence(), window }), /minimize/);
  for (const close of [
    { tabs: 1, sessions: 0 },
    { tabs: 0, sessions: 1 },
  ])
    assert.throws(() => checkTerminalEvidence({ ...evidence(), close }), /still open/);
  for (const name of ["idle-timeout", "ctrl-w"]) {
    const invalid = evidence();
    invalid.events.splice(2, 0, { name });
    assert.throws(() => checkTerminalEvidence(invalid), /idle transport|reached the shell/);
  }
  for (const name of ["keepalive", "closed", "echo"]) {
    const invalid = evidence();
    invalid.events = invalid.events.filter((event) => event.name !== name);
    assert.throws(() => checkTerminalEvidence(invalid), /keepalive|close/);
  }
});

test(
  "the terminal fixture refuses to start outside hosted Windows",
  {
    skip:
      process.platform === "win32" &&
      process.env.GITHUB_ACTIONS === "true" &&
      process.env.RUNNER_ENVIRONMENT === "github-hosted",
  },
  async () => {
    await assert.rejects(prepareTerminalCheck({}), { code: "ERR_ASSERTION" });
  },
);
