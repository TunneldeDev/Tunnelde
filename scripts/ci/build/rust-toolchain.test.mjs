import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import yaml from "js-yaml";
import { bash } from "../development/bash.mjs";

const action = yaml.load(
  readFileSync(new URL("../../../.github/actions/setup-rust/action.yml", import.meta.url), "utf8"),
);
const recovery = action.runs.steps.find((step) => step.run);

function simulate({ failures, components = "", targets = "" }) {
  const result = spawnSync(bash, ["--noprofile", "--norc", "-eo", "pipefail"], {
    env: { ...process.env, FAILURES: String(failures), COMPONENTS: components, TARGETS: targets },
    encoding: "utf8",
    input: `
      attempt=0
      sleep() { :; }
      rustup() {
        echo "rustup $*"
        if [ "$1" = toolchain ]; then
          attempt=$((attempt + 1))
          [ "$attempt" -gt "$FAILURES" ]
        fi
      }
      rustc() { echo "rustc $*"; }
      cargo() { echo "cargo $*"; }
      ${recovery.run}
    `,
  });
  assert.ifError(result.error);
  const commands = result.stdout.split(/\r?\n/).filter((line) => line.startsWith("rustup "));
  return { commands, result };
}

test("Rust recovery repeats all requested components and targets before activating stable", () => {
  const { commands, result } = simulate({
    failures: 1,
    components: "clippy, rustfmt",
    targets: "aarch64-apple-darwin,x86_64-apple-darwin",
  });
  assert.equal(result.status, 0, result.stderr);
  const install = commands[0];
  assert.match(install, /^rustup toolchain install stable /);
  for (const flag of [
    "--component clippy",
    "--component rustfmt",
    "--target aarch64-apple-darwin",
    "--target x86_64-apple-darwin",
  ])
    assert.ok(install.includes(flag), install);
  assert.deepEqual(commands, [install, install, "rustup override set stable"]);
});

test("Rust recovery fails closed after bounded attempts without activating a stale compiler", () => {
  const { commands, result } = simulate({ failures: 100 });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(commands.length, 4);
  for (const command of commands) {
    assert.match(command, /^rustup toolchain install stable /);
    assert.doesNotMatch(command, /--target|--component/);
  }
});
