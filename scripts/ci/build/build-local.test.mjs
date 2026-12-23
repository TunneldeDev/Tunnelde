import assert from "node:assert/strict";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { buildLocal, repositoryRoot } from "./build-local.mjs";
import { fixture } from "./local-build-fixture.mjs";
import { packagingCommand } from "./local-build-process.mjs";

test("packaging explicitly opts into Windows overwrite while release config and concurrent source edits survive", async (t) => {
  const f = fixture(t);
  f.upstream("2.13.0");
  const releaseConfig = JSON.parse(f.read("src-tauri/tauri.conf.json"));
  releaseConfig.productName = "Tunnelde";
  releaseConfig.identifier = "dev.tunnelde.app";
  releaseConfig.bundle.windows = {
    allowDowngrades: false,
    nsis: { installMode: "currentUser" },
  };
  releaseConfig.plugins = { updater: { requireSignedVersion: true, pubkey: "release key" } };
  f.write("src-tauri/tauri.conf.json", `${JSON.stringify(releaseConfig)}\n`);
  f.write("src-tauri/Cargo.toml", `${f.read("src-tauri/Cargo.toml")}# original local edit\n`);
  f.write("src/generated.gen.ts", "ignored generated input\n");
  f.write("dist/index.html", "previous frontend output\n");
  const before = f.contents();
  let configPath;
  const result = await buildLocal({
    root: f.root,
    env: {
      CI: "true",
      TAURI_CONFIG: "stale override",
      TUNNELDE_LOCAL_BUILD_VERSION: "stale version",
    },
    log: () => {},
    packageBuild: async ({ root, config, env }) => {
      configPath = config;
      assert.equal(root, f.root);
      assert.deepEqual(f.contents(), before);
      const value = JSON.parse(readFileSync(config, "utf8"));
      assert.deepEqual(value, {
        version: env.TUNNELDE_LOCAL_BUILD_VERSION,
        bundle: { createUpdaterArtifacts: false, windows: { allowDowngrades: true } },
      });
      assert.equal(env.TAURI_CONFIG, undefined);
      assert.equal(env.CI, "true");
      assert.equal(f.read("src/generated.gen.ts"), "ignored generated input\n");
      assert.equal(f.read("dist/index.html"), "previous frontend output\n");
      f.write("src-tauri/Cargo.toml", `${before["src-tauri/Cargo.toml"]}# concurrent user edit\n`);
      return { code: 0 };
    },
  });
  assert.match(result.version, /^2\.13\.0-debug\./);
  assert.equal(result.code, 0);
  assert.equal(existsSync(dirname(configPath)), false);
  assert.equal(
    f.read("src-tauri/Cargo.toml"),
    `${before["src-tauri/Cargo.toml"]}# concurrent user edit\n`,
  );
  for (const path of Object.keys(before).filter((path) => !path.endsWith("Cargo.toml")))
    assert.equal(f.read(path), before[path]);
});

test("packaging failure and startup errors clean only the temporary config and never rewrite sources", async (t) => {
  for (const outcome of ["exit", "throw"]) {
    const f = fixture(t);
    const before = f.contents();
    let configPath;
    const promise = buildLocal({
      root: f.root,
      log: () => {},
      packageBuild: async ({ config }) => {
        configPath = config;
        if (outcome === "throw") throw new Error("packaging startup failed");
        return { code: 7 };
      },
    });
    if (outcome === "throw") await assert.rejects(promise, /packaging startup failed/);
    else assert.equal((await promise).code, 7);
    assert.equal(existsSync(dirname(configPath)), false);
    assert.deepEqual(f.contents(), before);
    assert.equal(f.git("status", "--porcelain"), "");
  }
});

test("invalid requests do not hand off packaging or mutate sources", async (t) => {
  const f = fixture(t);
  const before = f.contents();
  const packageBuild = () => assert.fail("unexpected packaging");
  await assert.rejects(
    buildLocal({ root: f.root, args: ["--base-version", "bad"], packageBuild }),
    /canonical stable/,
  );
  assert.deepEqual(f.contents(), before);
});

test("packaging uses Node argv without a shell and resolves existing relative dependency links", (t) => {
  const f = fixture(t);
  const modules = join(f.root, "dependencies");
  f.write("dependencies/@tauri-apps/cli/package.json", '{"name":"@tauri-apps/cli"}');
  f.write("dependencies/@tauri-apps/cli/tauri.js", "// fixture\n");
  symlinkSync(
    process.platform === "win32" ? modules : "dependencies",
    join(f.root, "node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  );
  const config = join(f.root, "config with '&.gen.json");
  const [cli, ...args] = packagingCommand(f.root, config);
  assert.equal(resolve(cli), join(modules, "@tauri-apps/cli/tauri.js"));
  assert.deepEqual(args, ["build", "--config", config]);
  // Also resolve the actual installed CLI without installing into this worktree.
  assert.match(packagingCommand(repositoryRoot, config)[0], /tauri\.js$/);
});
