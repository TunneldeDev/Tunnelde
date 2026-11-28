import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { signingConfig, verifyBundle } from "../publishing/macos-signing.mjs";

const env = {
  APPLE_CERTIFICATE: "isolated-fixture",
  APPLE_CERTIFICATE_PASSWORD: "isolated-fixture",
  APPLE_SIGNING_IDENTITY: "Tunnelde Release Signing",
  MACOS_SIGNING_CERTIFICATE_SHA1: "A".repeat(40),
};

test("release signing requires a persistent certificate and its pinned fingerprint", () => {
  assert.equal(signingConfig(env).fingerprint, "A".repeat(40));
  for (const name of Object.keys(env)) {
    assert.throws(() => signingConfig({ ...env, [name]: "" }), new RegExp(name));
  }
  for (const fingerprint of ["-", "a".repeat(39), "g".repeat(40), `${"a".repeat(40)}\n`]) {
    assert.throws(() => signingConfig({ ...env, MACOS_SIGNING_CERTIFICATE_SHA1: fingerprint }));
  }
  assert.throws(() => signingConfig({ ...env, APPLE_SIGNING_IDENTITY: "-" }));
});

test("bundle verification requires the pinned signer and identifier, even if signature integrity passes", () => {
  let calls = 0;
  verifyBundle("fixture.app", "com.tunnelde.app", env, (command, args) => {
    calls++;
    assert.equal(command, "/usr/bin/codesign");
    assert.deepEqual(args, [
      "--verify",
      "--deep",
      "--strict",
      "--test-requirement",
      `=identifier "com.tunnelde.app" and anchor = H"${"A".repeat(40)}"`,
      "fixture.app",
    ]);
  });
  assert.equal(calls, 1);
  assert.throws(() => verifyBundle("fixture.app", 'invalid"identifier', env));
  assert.throws(
    () =>
      verifyBundle("fixture.app", "com.tunnelde.app", env, () => {
        throw new Error("wrong signer, ad-hoc signature or invalid bundle");
      }),
    /wrong signer/,
  );
});

test("both macOS release architectures receive the persistent certificate without ad-hoc fallback", () => {
  const workflow = readFileSync(
    new URL("../../../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  assert(!workflow.includes("APPLE_SIGNING_IDENTITY=-"));
  assert(workflow.includes("macos-signing.mjs check-config"));
  assert(workflow.includes('macos-signing.mjs verify "${app}"'));
  assert(
    workflow.includes("startsWith(matrix.platform, 'macos') && secrets.APPLE_SIGNING_IDENTITY"),
  );
});

test(
  "rebuilt executables retain native Keychain authorization only with the same persistent signer",
  {
    skip: process.platform !== "darwin",
  },
  () => {
    execFileSync("python3", [fileURLToPath(new URL("macos-signing-fixture.py", import.meta.url))], {
      stdio: "pipe",
      timeout: 120_000,
    });
  },
);
