import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUILD_VERSION, releaseChannel } from "../../release/metadata/channels.mjs";

function stableVersion(version) {
  if (
    typeof version !== "string" ||
    version.trim() !== version ||
    !BUILD_VERSION.test(version) ||
    releaseChannel(`v${version}`) !== "stable"
  )
    throw new Error("Expected a canonical stable --base-version X.Y.Z");
  return version;
}

export function localBuildOptions(args) {
  if (!args.length) return {};
  if (args.length !== 2 || args[0] !== "--base-version")
    throw new Error("usage: pnpm build:local [--base-version X.Y.Z]");
  return { baseVersion: stableVersion(args[1]) };
}

export function localBuildIdentity(root, { baseVersion } = {}) {
  const git = (args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const hash = git(["rev-parse", "--short=12", "HEAD"]);
  if (baseVersion !== undefined)
    return { version: localDebugVersion(baseVersion, hash), baseVersion, source: "--base-version" };

  let upstream;
  try {
    upstream = git(["rev-parse", "--verify", "refs/remotes/upstream/main^{commit}"]);
  } catch {
    const checkedIn = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
    if (!BUILD_VERSION.test(checkedIn)) throw new Error("Invalid checked-in fallback version");
    baseVersion = stableVersion(checkedIn.split("-")[0]);
    return {
      version: localDebugVersion(baseVersion, hash),
      baseVersion,
      source: "checked-in package.json (upstream/main unavailable locally; no fetch)",
    };
  }
  baseVersion = stableVersion(JSON.parse(git(["show", `${upstream}:package.json`])).version);
  return {
    version: localDebugVersion(baseVersion, hash),
    baseVersion,
    source: "local upstream/main",
  };
}

export function localDebugVersion(baseVersion, hash) {
  stableVersion(baseVersion);
  if (typeof hash !== "string" || hash.trim() !== hash || !/^[a-f0-9]{12,64}$/.test(hash))
    throw new Error("Expected a Git short SHA with 12–64 lowercase hex digits");
  // Numeric-only hashes need a letter to preserve leading zeroes in SemVer.
  return `${baseVersion}-debug.${/^0\d+$/.test(hash) ? `g${hash}` : hash}`;
}

export function localBuildConfig(version) {
  if (!/^\d+\.\d+\.\d+-debug\.(?:[a-f0-9]{12,64}|g\d{12,64})$/.test(version))
    throw new Error("Expected a local debug version");
  const [base, suffix] = version.split("-debug.");
  if (localDebugVersion(base, suffix.replace(/^g/, "")) !== version)
    throw new Error("Expected a canonical local debug version");
  // Opt in explicitly so local NSIS installers can overwrite newer release/debug builds.
  return {
    version,
    bundle: { createUpdaterArtifacts: false, windows: { allowDowngrades: true } },
  };
}
