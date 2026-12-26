import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const architectures = new Map([
  ["aarch64-apple-darwin", "arm64"],
  ["x86_64-apple-darwin", "x86_64"],
]);

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function plistString(key, value) {
  return `    <key>${escapeXml(key)}</key>\n    <string>${escapeXml(value)}</string>`;
}

export function createMacosAppBundle({
  target,
  binaryPath,
  outputDirectory,
  buildNumber,
  configPath = fileURLToPath(new URL("../../../src-tauri/tauri.conf.json", import.meta.url)),
}) {
  const architecture = architectures.get(target);
  if (!architecture) throw new Error(`Unsupported macOS target: ${target}`);
  if (!/^\d+(?:\.\d+){0,2}$/.test(buildNumber)) {
    throw new Error(`Invalid macOS bundle build number: ${buildNumber}`);
  }

  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const iconRelativePath = config.bundle?.icon?.find((path) => path.endsWith(".icns"));
  const minimumSystemVersion = config.bundle?.macOS?.minimumSystemVersion;
  if (!config.productName || !config.identifier || !config.version || !iconRelativePath) {
    throw new Error("Tauri configuration is missing macOS app bundle metadata");
  }
  if (!minimumSystemVersion)
    throw new Error("Tauri configuration is missing macOS minimum version");

  const appDirectory = join(outputDirectory, `${config.productName}.app`);
  const contentsDirectory = join(appDirectory, "Contents");
  const executableDirectory = join(contentsDirectory, "MacOS");
  const resourcesDirectory = join(contentsDirectory, "Resources");
  const executableName = "tunnelde";
  const iconPath = resolve(dirname(configPath), iconRelativePath);

  mkdirSync(executableDirectory, { recursive: true });
  mkdirSync(resourcesDirectory, { recursive: true });
  copyFileSync(binaryPath, join(executableDirectory, executableName));
  chmodSync(join(executableDirectory, executableName), 0o755);
  copyFileSync(iconPath, join(resourcesDirectory, "icon.icns"));

  const infoPlist = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "  <dict>",
    plistString("CFBundleDevelopmentRegion", "en"),
    plistString("CFBundleDisplayName", config.productName),
    plistString("CFBundleExecutable", executableName),
    plistString("CFBundleIconFile", "icon.icns"),
    plistString("CFBundleIdentifier", config.identifier),
    plistString("CFBundleInfoDictionaryVersion", "6.0"),
    plistString("CFBundleName", config.productName),
    plistString("CFBundlePackageType", "APPL"),
    plistString("CFBundleShortVersionString", config.version),
    plistString("CFBundleSignature", "????"),
    plistString("CFBundleVersion", buildNumber),
    plistString("LSMinimumSystemVersion", minimumSystemVersion),
    "    <key>CFBundleSupportedPlatforms</key>",
    "    <array>",
    "      <string>MacOSX</string>",
    "    </array>",
    "    <key>NSHighResolutionCapable</key>",
    "    <true/>",
    "    <key>NSPrincipalClass</key>",
    "    <string>NSApplication</string>",
    "  </dict>",
    "</plist>",
    "",
  ].join("\n");
  writeFileSync(join(contentsDirectory, "Info.plist"), infoPlist);
  writeFileSync(join(contentsDirectory, "PkgInfo"), "APPL????");

  return { appDirectory, architecture };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [target, binaryPath, outputDirectory, buildNumber] = process.argv.slice(2);
  if (!target || !binaryPath || !outputDirectory || !buildNumber) {
    throw new Error(
      "Usage: macos-app-bundle.mjs <target> <binary> <output-directory> <build-number>",
    );
  }

  const bundle = createMacosAppBundle({ target, binaryPath, outputDirectory, buildNumber });
  process.stdout.write(`Assembled ${bundle.architecture} app bundle at ${bundle.appDirectory}\n`);
}
