#!/usr/bin/env bash
# Both native checks share the existing Mac during full CI. Manual acceptance
# checks just the tool it is about to use, in the same hosted account.
set -euo pipefail
case "${1:-all}" in
  all|probe|original) ;;
  *) exit 2 ;;
esac

if [[ "${1:-all}" == all || "${1:-all}" == probe ]]; then
  xcrun clang -fobjc-arc -Wall -Wextra -Werror \
    -framework AppKit -framework ApplicationServices -framework SystemConfiguration \
    scripts/qa/macos-upgrade/probe.m -o "$RUNNER_TEMP/tunnelde-ota-probe-compile-check"
  "$RUNNER_TEMP/tunnelde-ota-probe-compile-check" --format-test > "$RUNNER_TEMP/probe-format.json"
  node --input-type=module -e 'import { readFileSync } from "node:fs"; import { requireCapabilities } from "./scripts/qa/macos-upgrade/guard.mjs"; requireCapabilities(JSON.parse(readFileSync(process.argv[1], "utf8")));' "$RUNNER_TEMP/probe-format.json"
fi

if [[ "${1:-all}" == all || "${1:-all}" == original ]]; then
  xcrun clang -fobjc-arc -Wall -Wextra -Werror \
    -framework AppKit -framework ApplicationServices -framework Security \
    -framework LocalAuthentication -framework SystemConfiguration \
    scripts/qa/macos-upgrade/driver.m -o "$RUNNER_TEMP/tunnelde-public-driver-check"
  node --input-type=module -e 'import assert from "node:assert/strict"; import { spawnSync } from "node:child_process"; const r = spawnSync(process.argv[1], ["capabilities"], { env: { ...process.env, GITHUB_EVENT_NAME: "pull_request" }, encoding: "utf8", timeout: 10000 }); assert.equal(r.status, 2); assert.match(r.stderr, /Refusing/);' "$RUNNER_TEMP/tunnelde-public-driver-check"
fi
