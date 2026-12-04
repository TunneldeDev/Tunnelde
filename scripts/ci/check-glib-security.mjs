import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const GLIB_SECURITY_FLOOR = [0, 20, 0];

function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!match) throw new Error(`Unsupported glib version: ${version}`);
  return match.slice(1).map(Number);
}

function compareVersions(left, right) {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function findVulnerableGlibPackages(packages) {
  return packages.filter(
    (pkg) =>
      pkg.name === "glib" && compareVersions(parseVersion(pkg.version), GLIB_SECURITY_FLOOR) < 0,
  );
}

function main() {
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      ["metadata", "--format-version", "1", "--locked", "--manifest-path", "src-tauri/Cargo.toml"],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] },
    ),
  );
  const glibPackages = metadata.packages.filter((pkg) => pkg.name === "glib");
  if (glibPackages.length === 0) throw new Error("Cargo metadata did not contain glib");
  const vulnerable = findVulnerableGlibPackages(glibPackages);
  if (vulnerable.length > 0) {
    const versions = vulnerable.map((pkg) => pkg.version).join(", ");
    throw new Error(`glib ${versions} is below the GHSA-wrw7-89jp-8q8g fix floor 0.20.0`);
  }
  console.log(`glib security floor ok: ${glibPackages.map((pkg) => pkg.version).join(", ")}`);
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) main();
