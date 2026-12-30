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

test("macOS cross-build uses the shared osxcross action for CI and release binaries", () => {
  assert.deepEqual(Object.keys(workflow.on).sort(), ["workflow_call", "workflow_dispatch"]);
  assert.equal(workflow.permissions.contents, "read");
  assert.equal(workflow.on.workflow_call.inputs.source_ref.required, true);
  assert.equal(workflow.on.workflow_call.inputs.artifact_name.required, false);
  assert.equal(workflow.jobs.build["runs-on"], "ubuntu-24.04");

  const steps = workflow.jobs.build.steps;
  const setup = yaml.load(
    readFileSync(
      new URL("../../../.github/actions/setup-osxcross/action.yml", import.meta.url),
      "utf8",
    ),
  );
  const setupSteps = setup.runs.steps;
  assert(steps.some((step) => step.uses === "./.cross-tools/.github/actions/setup-osxcross"));
  const linkerPath = setupSteps.find(
    (step) => step.name === "Install osxcross dependencies and LLVM linker",
  );
  const osxcrossBuild = setupSteps.find(
    (step) => step.name === "Build osxcross toolchain from the macOS SDK",
  );
  const sdkDownload = setupSteps.find(
    (step) => step.name === "Download and verify the macOS 15.5 SDK",
  );
  assert.match(sdkDownload.env.SDK_URL, /joseluisq\/macosx-sdks/);
  assert.match(sdkDownload.env.SDK_ARCHIVE, /MacOSX15\.5\.sdk\.tar\.xz/);
  assert.match(sdkDownload.env.SDK_SHA256, /^[a-f0-9]{64}$/);
  assert.match(sdkDownload.run, /sha256sum --check/);
  assert.match(linkerPath.run, /llvm-config --bindir/);
  assert.match(linkerPath.run, /ld64\.lld/);
  assert.match(osxcrossBuild.run, /ENABLE_ARCHS="arm64 x86_64"/);
  const configuration = setupSteps.find(
    (step) => step.name === "Configure both macOS Rust and C targets",
  );
  assert.match(configuration.run, /\/osxcross-conf/);
  assert.match(configuration.run, /awk -F'"'/);
  assert.match(configuration.run, /OSXCROSS_SDK=/);
  assert.match(configuration.run, /CC_%s=%s-clang\\nCC_%s=%s-clang/);
  assert.equal(
    setupSteps.find((step) => step.with?.repository === "tpoechtrager/osxcross").with.ref,
    "76d9dc15fec98fb87ec3dab9701251a8a37f3bd7",
  );

  const workflowText = readFileSync(
    new URL("../../../.github/workflows/macos-cross-build.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflowText, /aarch64-apple-darwin/);
  assert.match(workflowText, /x86_64-apple-darwin/);
  assert.match(workflowText, /tauri\/custom-protocol/);
  assert.match(workflowText, /--bin tunnelde-cli/);
  assert.match(workflowText, /COMPILE_TESTS/);
  assert.match(workflowText, /Mach-O test executables require macOS to run/);
  assert.match(workflowText, /plistlib\.load/);
});

test("release workflow cross-compiles every macOS channel and packages targets on one Mac", () => {
  const releaseWorkflow = yaml.load(
    readFileSync(new URL("../../../.github/workflows/release.yml", import.meta.url), "utf8"),
  );
  const cross = releaseWorkflow.jobs["cross-macos"];
  assert.equal(cross.uses, "./.github/workflows/macos-cross-build.yml");
  assert.equal(cross.if.includes("beta."), false);
  assert.equal(cross.with.use_rust_cache, "${{ inputs.use_rust_cache }}");
  const packaging = releaseWorkflow.jobs["package-macos"];
  assert.equal(packaging.strategy, undefined);
  const fallback = releaseWorkflow.on.workflow_dispatch.inputs.use_intel_macos_runner;
  assert.equal(fallback?.type, "boolean");
  assert.equal(fallback.default, false);
  // This job receives signing secrets. Never accept an arbitrary runner label.
  assert.equal(
    packaging["runs-on"],
    "${{ inputs.use_intel_macos_runner && 'macos-15-intel' || 'macos-latest' }}",
  );
  assert(packaging.steps.some((step) => step.run?.includes("macos-signing-fixture.py")));
  const bundle = packaging.steps.find(
    (step) => step.name === "Bundle, sign and verify prebuilt macOS architectures",
  ).run;
  assert.match(bundle, /cross-macos-binaries\/\${architecture}\/\${executable}/);
  assert.match(bundle, /tauri bundle --target/);
  assert.match(bundle, /macos-signing\.mjs verify/);
  assert.match(bundle, /stage-macos-release-assets\.mjs/);
  assert(packaging.steps.some((step) => step.name === "Restore frontend assets"));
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
