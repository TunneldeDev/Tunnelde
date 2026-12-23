import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";

export function packagingCommand(root, config) {
  const require = createRequire(join(root, "package.json"));
  return [require.resolve("@tauri-apps/cli/tauri.js"), "build", "--config", config];
}

export function runPackaging({ root, config, env }) {
  const child = spawn(process.execPath, packagingCommand(root, config), {
    cwd: root,
    env,
    stdio: "inherit",
    windowsHide: true,
  });
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve({ code: code ?? 1 }));
  });
}
