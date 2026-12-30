import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.[1-9])?$/;
const assetArchitectures = new Set(["aarch64", "x64"]);

function findSingleFile(directory, matches, description) {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && matches(entry.name))
    .map((entry) => join(directory, entry.name));
  if (files.length !== 1) {
    throw new Error(`Expected one ${description} in ${directory}, found ${files.length}`);
  }
  return files[0];
}

export function stageMacosReleaseAssets({ bundleRoot, version, architecture, outputDirectory }) {
  if (!versionPattern.test(version)) throw new Error(`Invalid macOS release version: ${version}`);
  if (!assetArchitectures.has(architecture))
    throw new Error(`Unsupported macOS asset architecture: ${architecture}`);

  const dmgPath = findSingleFile(join(bundleRoot, "dmg"), (name) => name.endsWith(".dmg"), "DMG");
  const updaterPath = findSingleFile(
    join(bundleRoot, "macos"),
    (name) => name.endsWith(".app.tar.gz"),
    "updater archive",
  );
  const signaturePath = `${updaterPath}.sig`;
  if (!existsSync(signaturePath) || !statSync(signaturePath).isFile()) {
    throw new Error(`Missing updater signature: ${signaturePath}`);
  }

  mkdirSync(outputDirectory, { recursive: true });
  const baseName = `Tunnelde_${version}_${architecture}`;
  const assets = [
    [dmgPath, join(outputDirectory, `${baseName}.dmg`)],
    [updaterPath, join(outputDirectory, `${baseName}.app.tar.gz`)],
    [signaturePath, join(outputDirectory, `${baseName}.app.tar.gz.sig`)],
  ];
  for (const [source, destination] of assets) copyFileSync(source, destination);
  return assets.map(([, destination]) => destination);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [bundleRoot, version, architecture, outputDirectory] = process.argv.slice(2);
  if (!bundleRoot || !version || !architecture || !outputDirectory) {
    throw new Error(
      "Usage: stage-macos-release-assets.mjs <bundle-root> <version> <architecture> <output-directory>",
    );
  }
  const assets = stageMacosReleaseAssets({ bundleRoot, version, architecture, outputDirectory });
  for (const asset of assets) process.stdout.write(`${asset}\n`);
}
