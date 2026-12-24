#!/usr/bin/env node
// Local installers and binaries share a version without editing release manifests.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  localBuildConfig,
  localBuildIdentity,
  localBuildOptions,
} from "./local-build-identity.mjs";
import { runPackaging } from "./local-build-process.mjs";

export const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));

export async function buildLocal({
  root = repositoryRoot,
  args = [],
  env = process.env,
  packageBuild = runPackaging,
  log = console.log,
} = {}) {
  const options = localBuildOptions(args);
  const identity = localBuildIdentity(root, options);
  const configValue = localBuildConfig(identity.version);
  const directory = mkdtempSync(join(tmpdir(), "tunnelde-build-"));
  try {
    const config = join(directory, "tauri.local.gen.json");
    writeFileSync(config, `${JSON.stringify(configValue, null, 2)}\n`);
    log(`[local build] ${identity.version} from ${identity.source}`);
    const childEnv = { ...env };
    for (const key of ["TAURI_CONFIG", "TAURI_APP_PATH", "TAURI_FRONTEND_PATH"])
      delete childEnv[key];
    childEnv.TUNNELDE_LOCAL_BUILD_VERSION = identity.version;
    const result = await packageBuild({ root, config, env: childEnv });
    return { ...identity, ...result };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await buildLocal({ args: process.argv.slice(2) });
    process.exitCode = result.code;
  } catch (error) {
    console.error(`[local build] ${error.message}`);
    process.exitCode = 1;
  }
}
