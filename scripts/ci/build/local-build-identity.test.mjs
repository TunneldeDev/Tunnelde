import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUILD_VERSION,
  PUBLISH_VERSION,
  assertPublishableTag,
  releaseChannel,
} from "../../release/metadata/channels.mjs";
import { versionContents } from "../../release/metadata/version-files.mjs";
import {
  localBuildConfig,
  localBuildIdentity,
  localBuildOptions,
  localDebugVersion,
} from "./local-build-identity.mjs";
import { fixture } from "./local-build-fixture.mjs";

test("local identity defaults to locally available upstream stable and allows an explicit next stable base", (t) => {
  const f = fixture(t);
  f.upstream("2.13.0");
  const hash = f.git("rev-parse", "--short=12", "HEAD");
  assert.deepEqual(localBuildIdentity(f.root), {
    version: localDebugVersion("2.13.0", hash),
    baseVersion: "2.13.0",
    source: "local upstream/main",
  });
  assert.equal(
    localBuildIdentity(f.root, { baseVersion: "2.14.0" }).version,
    localDebugVersion("2.14.0", hash),
  );
  assert.deepEqual(localBuildOptions(["--base-version", "2.14.0"]), { baseVersion: "2.14.0" });
  assert.equal(f.git("status", "--porcelain"), "");
});

test("offline fallback reports the checked-in core without requiring remotes or fetching", (t) => {
  const f = fixture(t);
  f.write("package.json", '{"version":"0.26.1-beta.3"}\n');
  const info = localBuildIdentity(f.root);
  assert.equal(info.baseVersion, "0.26.1");
  assert.match(info.source, /upstream\/main unavailable locally; no fetch/);
  assert.match(info.version, /^0\.26\.1-debug\./);
  f.write("package.json", '{"version":"broken"}');
  assert.throws(() => localBuildIdentity(f.root), /fallback version/);
});

test("an existing upstream with invalid or prerelease metadata fails instead of using a stale fallback", (t) => {
  const f = fixture(t);
  f.upstream("2.14.0-beta.1");
  assert.throws(() => localBuildIdentity(f.root), /canonical stable/);
  assert.match(localBuildIdentity(f.root, { baseVersion: "2.14.0" }).version, /^2\.14\.0-debug\./);
});

test("local input validation preserves valid SHA suffixes and protects the numeric leading-zero exception", () => {
  for (const args of [
    ["--base-version"],
    ["--config", "other.json"],
    ["--base-version", "2.13.0", "extra"],
  ])
    assert.throws(() => localBuildOptions(args), /usage/);
  for (const base of [
    "v2.13.0",
    "02.13.0",
    "2.13",
    "2.13.0-beta.1",
    "2.13.0+build",
    "2.13.0\n",
    "2.13.0;echo bad",
    undefined,
  ])
    assert.throws(() => localDebugVersion(base, "abcdef012345"), /canonical stable/);
  for (const hash of [
    "abcdef1",
    "ABCDEF012345",
    "a".repeat(65),
    "$(whoami)",
    "abcdef012345\n",
    "gabcdef012345",
  ])
    assert.throws(() => localDebugVersion("2.13.0", hash), /Git short SHA/);
  for (const hash of ["abcdef012345", "0abcdef12345", "123456789012", "abcdef0123456789"])
    assert.equal(localDebugVersion("2.13.0", hash), `2.13.0-debug.${hash}`);
  assert.equal(localDebugVersion("2.13.0", "012345678901"), "2.13.0-debug.g012345678901");
  for (const version of [
    "2.13.0",
    "2.13.0-debug.012345678901",
    "02.13.0-debug.abcdef012345",
    "2.13.0-debug.gabcdef012345",
  ])
    assert.throws(() => localBuildConfig(version), /local debug version|canonical stable/);
});

test("local config explicitly enables Windows replacement and disables updater artifacts", () => {
  for (const version of [
    "0.0.0-debug.abcdef012345",
    "2.13.0-debug.g012345678901",
    "99.0.0-debug.123456789012",
  ])
    assert.deepEqual(localBuildConfig(version), {
      version,
      bundle: { createUpdaterArtifacts: false, windows: { allowDowngrades: true } },
    });
});

test("local identities cannot be release tags or pass release manifest generation", (t) => {
  const f = fixture(t);
  const version = localDebugVersion("2.13.0", "abcdef012345");
  assert.equal(BUILD_VERSION.test(version), false);
  assert.equal(PUBLISH_VERSION.test(version), false);
  assert.throws(() => assertPublishableTag(`v${version}`), /Release policy/);
  assert.throws(() => releaseChannel(`v${version}`), /Invalid release tag/);
  const before = f.contents();
  assert.throws(() => versionContents(before, version), /invalid version/);
  assert.deepEqual(f.contents(), before);
});
