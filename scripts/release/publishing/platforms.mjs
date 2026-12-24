import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const platforms = [
  { platform: "windows-latest", name: "windows-x86_64", args: "" },
  // Explicit targets keep both release architectures independent of the runner host.
  {
    platform: "macos-latest",
    name: "macos-aarch64",
    target: "aarch64-apple-darwin",
    arch: "arm64",
    assetArch: "aarch64",
    args: "--target aarch64-apple-darwin",
  },
  {
    // macos-latest is the Apple Silicon image. Keep the Intel build on the
    // matching hosted runner so both macOS release jobs can start together.
    platform: "macos-26-intel",
    name: "macos-x86_64",
    target: "x86_64-apple-darwin",
    arch: "x86_64",
    assetArch: "x64",
    args: "--target x86_64-apple-darwin",
  },
  { platform: "ubuntu-22.04", name: "linux-x86_64", args: "" },
];

/** Partial recovery reuses the immutable tag and full final asset verification. */
export function releasePlatforms(selection = "all", { crossMacos = false } = {}) {
  const selected = platforms.filter((item) => selection === "all" || item.name === selection);
  if (!selected.length) throw new Error(`Unknown release platform: ${selection}`);
  const planned =
    crossMacos && selection === "all"
      ? selected.filter((item) => !item.name.startsWith("macos-"))
      : selected;
  return planned.map((item) => ({ ...item }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const matrix = releasePlatforms(process.env.RELEASE_PLATFORM ?? "all", {
    crossMacos: process.env.CROSS_MACOS === "true",
  });
  if (!process.env.GITHUB_OUTPUT) throw new Error("GITHUB_OUTPUT is required");
  appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${JSON.stringify(matrix)}\n`);
}
