import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import yaml from "js-yaml";
import { createMacosAppBundle } from "../experimental/macos-app-bundle.mjs";
import { stageMacosReleaseAssets } from "../experimental/stage-macos-release-assets.mjs";

const workflow = yaml.load(
  readFileSync(
    new URL("../../../.github/workflows/macos-cross-build.yml", import.meta.url),
    "utf8",
  ),
);

test("experimental macOS cross-build packages DMGs and uploads them only as Actions artifacts", () => {
  assert.deepEqual(Object.keys(workflow.on).sort(), [
    "pull_request",
    "workflow_call",
    "workflow_dispatch",
  ]);
  assert.deepEqual(workflow.on.pull_request.paths, [
    ".github/workflows/macos-cross-build.yml",
    ".github/workflows/release.yml",
    "scripts/release/experimental/**",
    "scripts/release/publishing/platforms.mjs",
    "scripts/release/tests/macos-cross-build.test.mjs",
    "scripts/release/tests/platforms.test.mjs",
  ]);
  assert.equal(workflow.permissions.contents, "read");
  assert.equal(workflow.on.workflow_call.inputs.source_ref.required, true);
  assert.equal(workflow.on.workflow_call.inputs.artifact_name.required, true);
  assert.equal(workflow.jobs.build["runs-on"], "ubuntu-24.04");

  const steps = workflow.jobs.build.steps;
  const linkerPath = steps.find((step) => step.name === "Add LLVM linker tools to PATH");
  const osxcrossBuild = steps.find(
    (step) => step.name === "Build osxcross toolchain from the macOS SDK",
  );
  const sdkDownload = steps.find((step) => step.name === "Download and verify the macOS 15.5 SDK");
  assert.match(sdkDownload.env.SDK_URL, /joseluisq\/macosx-sdks/);
  assert.match(sdkDownload.env.SDK_ARCHIVE, /MacOSX15\.5\.sdk\.tar\.xz/);
  assert.match(linkerPath.run, /llvm-config --bindir/);
  assert.match(linkerPath.run, /ld64\.lld/);
  assert.match(osxcrossBuild.run, /\/osxcross-conf/);
  assert.match(osxcrossBuild.run, /awk -F'"'/);
  assert.match(osxcrossBuild.run, /OSXCROSS_SDK=/);

  const packager = steps.find((step) => step.name === "Install pinned Zapp DMG packager");
  assert.equal(packager.env.ZAPP_VERSION, "v1.7.1");
  assert.match(packager.run, /scripts\/install\.sh/);

  const dmg = steps.find((step) => step.name === "Package experimental macOS DMG artifacts");
  assert.match(dmg.run, /zapp dmg/);
  assert.match(dmg.run, /--no-sign/);
  assert.match(dmg.run, /--no-notarize/);
  assert.match(dmg.run, /Tunnelde-macos-\$\{architecture\}-experimental\.dmg/);

  const upload = steps.find((step) => step.name === "Upload experimental macOS DMG installers");
  assert.equal(upload.uses, "actions/upload-artifact@v4");
  assert.equal(upload.with.path, "artifacts/Tunnelde-macos-*-experimental.dmg");
  assert.equal(upload.with["if-no-files-found"], "error");
  assert.equal(upload.with["retention-days"], 14);

  const workflowText = readFileSync(
    new URL("../../../.github/workflows/macos-cross-build.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflowText, /aarch64-apple-darwin/);
  assert.match(workflowText, /x86_64-apple-darwin/);
  assert.match(workflowText, /tauri\/custom-protocol/);
  assert.match(workflowText, /--bin tunnelde-cli/);
  assert.match(workflowText, /artifacts\/\$\{architecture\}\/tunnelde-cli/);
  assert.match(workflowText, /SDK_SHA256:/);
  assert.match(workflowText, /76d9dc15fec98fb87ec3dab9701251a8a37f3bd7/);
  assert.match(workflowText, /plistlib\.load/);
  assert.match(workflowText, /Upload cross-compiled binaries for the Beta release/);
  assert.doesNotMatch(
    workflowText,
    /tauri-apps\/tauri-action|releaseId:|softprops\/action-gh-release/,
  );
});

test("release workflow uses Linux cross-compilation for Beta macOS binaries", () => {
  const releaseWorkflow = yaml.load(
    readFileSync(new URL("../../../.github/workflows/release.yml", import.meta.url), "utf8"),
  );
  assert.equal(
    releaseWorkflow.jobs["cross-macos"].uses,
    "./.github/workflows/macos-cross-build.yml",
  );
  assert.equal(releaseWorkflow.jobs["package-macos"]["runs-on"], "macos-latest");
  assert.match(
    releaseWorkflow.jobs["package-macos"].steps.find(
      (step) => step.name === "Bundle and sign the prebuilt macOS application",
    ).run,
    /tauri bundle --target/,
  );
  assert.match(
    releaseWorkflow.jobs["package-macos"].steps.find(
      (step) => step.name === "Download Linux cross-compiled binary",
    ).with.name,
    /cross-macos-binaries-/,
  );
  const installBinary = releaseWorkflow.jobs["package-macos"].steps.find(
    (step) => step.name === "Install cross-compiled binary",
  ).run;
  assert.match(installBinary, /cross-macos-binaries\/\$\{ARCH\}\/tunnelde-cli/);
});

test("app bundle assembly preserves the executable and Tauri macOS metadata", () => {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), "tunnelde-macos-bundle-"));
  try {
    const binaryPath = join(temporaryDirectory, "tunnelde");
    const outputDirectory = join(temporaryDirectory, "arm64");
    writeFileSync(binaryPath, "mock Mach-O executable");

    const { appDirectory, architecture } = createMacosAppBundle({
      target: "aarch64-apple-darwin",
      binaryPath,
      outputDirectory,
      buildNumber: "42.1",
    });

    assert.equal(architecture, "arm64");
    assert.equal(
      readFileSync(join(appDirectory, "Contents", "MacOS", "tunnelde"), "utf8"),
      "mock Mach-O executable",
    );
    assert.equal(readFileSync(join(appDirectory, "Contents", "PkgInfo"), "utf8"), "APPL????");
    assert.match(
      readFileSync(join(appDirectory, "Contents", "Info.plist"), "utf8"),
      /<string>dev\.tunnelde\.app<\/string>/,
    );
    assert.match(
      readFileSync(join(appDirectory, "Contents", "Info.plist"), "utf8"),
      /<string>12\.0<\/string>/,
    );
    assert.throws(
      () =>
        createMacosAppBundle({
          target: "linux-x86_64",
          binaryPath,
          outputDirectory,
          buildNumber: "42.1",
        }),
      /Unsupported macOS target/,
    );
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});

test("versioned macOS release assets are staged from Tauri bundle output", () => {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), "tunnelde-macos-assets-"));
  try {
    const bundleRoot = join(temporaryDirectory, "bundle");
    const outputDirectory = join(temporaryDirectory, "release-assets");
    mkdirSync(join(bundleRoot, "dmg"), { recursive: true });
    mkdirSync(join(bundleRoot, "macos"), { recursive: true });
    writeFileSync(join(bundleRoot, "dmg", "Tunnelde_2.14.0-beta.9_x64.dmg"), "dmg");
    writeFileSync(join(bundleRoot, "macos", "Tunnelde_2.14.0-beta.9_x64.app.tar.gz"), "archive");
    writeFileSync(
      join(bundleRoot, "macos", "Tunnelde_2.14.0-beta.9_x64.app.tar.gz.sig"),
      "signature",
    );

    const assets = stageMacosReleaseAssets({
      bundleRoot,
      version: "2.14.0-beta.9",
      architecture: "x64",
      outputDirectory,
    });
    assert.deepEqual(
      assets.map((path) => path.split(/[\\/]/).at(-1)),
      [
        "Tunnelde_2.14.0-beta.9_x64.dmg",
        "Tunnelde_2.14.0-beta.9_x64.app.tar.gz",
        "Tunnelde_2.14.0-beta.9_x64.app.tar.gz.sig",
      ],
    );
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});
