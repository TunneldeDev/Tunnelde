import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function signingConfig(env) {
  for (const name of ["APPLE_CERTIFICATE", "APPLE_CERTIFICATE_PASSWORD"]) {
    if (!env[name]?.trim()) throw new Error(`macOS release signing requires ${name}`);
  }
  return keychainIdentity(env);
}

/** Once imported, the persistent identity and its pin suffice for signing and verification. */
function keychainIdentity(env) {
  for (const name of ["APPLE_SIGNING_IDENTITY", "MACOS_SIGNING_CERTIFICATE_SHA1"]) {
    if (!env[name]?.trim()) throw new Error(`macOS release signing requires ${name}`);
  }
  const fingerprint = env.MACOS_SIGNING_CERTIFICATE_SHA1;
  if (fingerprint.length !== 40 || /[^a-fA-F0-9]/.test(fingerprint)) {
    throw new Error("Invalid MACOS_SIGNING_CERTIFICATE_SHA1");
  }
  if (env.APPLE_SIGNING_IDENTITY === "-" || /[\r\n]/.test(env.APPLE_SIGNING_IDENTITY)) {
    throw new Error("A persistent code signing identity is required");
  }
  return { fingerprint };
}

/** Verify the stable publisher identity, not just the integrity of an ad-hoc signature. */
export function verifyBundle(bundle, identifier, env, run = execFileSync) {
  const { fingerprint } = keychainIdentity(env);
  if (!identifier || /[^A-Za-z0-9.-]/.test(identifier))
    throw new Error("Invalid bundle identifier");
  const requirement = `=identifier "${identifier}" and anchor = H"${fingerprint}"`;
  run(
    "/usr/bin/codesign",
    ["--verify", "--deep", "--strict", "--test-requirement", requirement, bundle],
    { stdio: "pipe", timeout: 30_000 },
  );
}

function security(...args) {
  return execFileSync("/usr/bin/security", args, {
    encoding: "utf8",
    stdio: "pipe",
    timeout: 30_000,
  });
}

// Import directly: Tauri's APPLE_CERTIFICATE importer only discovers Apple-named
// certificates. A private publisher certificate must keep its own truthful name.
function importCertificate(env) {
  signingConfig(env);
  if (!env.RUNNER_TEMP || !env.GITHUB_ENV) throw new Error("Actions runner required");
  const directory = mkdtempSync(join(env.RUNNER_TEMP, "tunnelde-signing-"));
  const original = security("list-keychains", "-d", "user")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^"|"$/g, ""));
  writeFileSync(join(directory, "original.json"), JSON.stringify(original), { mode: 0o600 });
  appendFileSync(env.GITHUB_ENV, `TUNNELDE_MACOS_SIGNING_DIR=${directory}\n`);
  const keychain = join(directory, "release.keychain-db");
  const certificate = join(directory, "certificate.p12");
  const password = randomBytes(32).toString("hex");
  writeFileSync(certificate, Buffer.from(env.APPLE_CERTIFICATE, "base64"), { mode: 0o600 });
  security("create-keychain", "-p", password, keychain);
  security("unlock-keychain", "-p", password, keychain);
  security("set-keychain-settings", "-t", "21600", "-u", keychain);
  security(
    "import",
    certificate,
    "-k",
    keychain,
    "-P",
    env.APPLE_CERTIFICATE_PASSWORD,
    "-T",
    "/usr/bin/codesign",
  );
  security(
    "set-key-partition-list",
    "-S",
    "apple-tool:,apple:,codesign:",
    "-s",
    "-k",
    password,
    keychain,
  );
  security("list-keychains", "-d", "user", "-s", ...original, keychain);
  rmSync(certificate);
}

function cleanupCertificate(env) {
  const directory = env.TUNNELDE_MACOS_SIGNING_DIR;
  if (!directory) return;
  const original = JSON.parse(readFileSync(join(directory, "original.json"), "utf8"));
  security("list-keychains", "-d", "user", "-s", ...original);
  try {
    security("delete-keychain", join(directory, "release.keychain-db"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === "check-config") {
      signingConfig(process.env);
    } else if (process.argv[2] === "import") {
      importCertificate(process.env);
    } else if (process.argv[2] === "cleanup") {
      cleanupCertificate(process.env);
    } else if (process.argv[2] === "verify" && process.argv[3]) {
      const { identifier } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
      verifyBundle(process.argv[3], identifier, process.env);
    } else {
      throw new Error("Usage: macos-signing.mjs check-config | import | cleanup | verify <bundle>");
    }
  } catch {
    // Do not include child process output or environment values in release logs.
    console.error(
      "macOS release signing failed. Configure APPLE_CERTIFICATE, APPLE_CERTIFICATE_PASSWORD, " +
        "APPLE_SIGNING_IDENTITY and MACOS_SIGNING_CERTIFICATE_SHA1 with a persistent code signing certificate. " +
        "Ad-hoc signing cannot preserve Keychain authorization across updates.",
    );
    process.exitCode = 1;
  }
}
