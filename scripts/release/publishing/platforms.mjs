import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const platforms = [
  { platform: "windows-latest", name: "windows-x86_64", args: "" },
  // Explicit targets keep both release architectures independent of the runner host.
  {
    name: "macos-aarch64",
    target: "aarch64-apple-darwin",
    arch: "arm64",
    assetArch: "aarch64",
    args: "--target aarch64-apple-darwin",
  },
  {
    name: "macos-x86_64",
    target: "x86_64-apple-darwin",
    arch: "x86_64",
    assetArch: "x64",
    args: "--target x86_64-apple-darwin",
  },
  { platform: "ubuntu-22.04", name: "linux-x86_64", args: "" },
];

/** Partial recovery reuses the immutable tag and full final asset verification. */
export function releasePlatforms(selection = "all") {
  const selected = platforms.filter(
    (item) =>
      selection === "all" ||
      item.name === selection ||
      (selection === "macos-all" && item.name.startsWith("macos-")),
  );
  if (!selected.length) throw new Error(`Unknown release platform: ${selection}`);
  return selected.map((item) => ({ ...item }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const selected = releasePlatforms(process.env.RELEASE_PLATFORM ?? "all");
  if (!process.env.GITHUB_OUTPUT) throw new Error("GITHUB_OUTPUT is required");
  const native = selected.filter((item) => !item.name.startsWith("macos-"));
  const macos = selected.filter((item) => item.name.startsWith("macos-"));
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `matrix=${JSON.stringify(native)}\nmacos_matrix=${JSON.stringify(macos)}\n`,
  );
}
