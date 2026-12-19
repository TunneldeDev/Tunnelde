import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function libraryTestExecutable(output) {
  const artifacts = output
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const tests = artifacts.filter(
    (artifact) =>
      artifact.reason === "compiler-artifact" &&
      artifact.profile?.test &&
      artifact.target?.kind?.some((kind) => ["lib", "rlib"].includes(kind)) &&
      artifact.target.name === "tunnelde_lib" &&
      artifact.executable,
  );
  if (tests.length !== 1) throw new Error("Expected one Tunnelde library test executable");
  return tests[0].executable;
}

export function platformFilters(platform) {
  if (platform !== "darwin" && platform !== "win32") throw new Error("Unsupported platform");
  const mac = platform === "darwin";
  return [
    "vault::",
    "services::credentials::",
    "plugins::api::domains::storage::secrets::",
    "services::operations::",
    "plugins::security::",
    "plugins::host_fields::",
    "services::hosts::read::",
    "network::",
    "plugins::tasks::preparation",
    "plugins::tasks::remote",
    "plugins::api::domains::connections::execution",
    ...(mac ? ["update::"] : []),
    "ssh::session",
    "ssh::keys::",
    "ssh::diagnostics",
    "ssh::forward",
    "services::forwarding::start",
    "services::forwarding::groups",
    "services::forwarding::connections",
    "services::hosts::transfer",
    "platform::window::close",
    "platform::application_actions",
    "plugins::runners::management::browser",
    "plugins::runners::transport::channel",
    "mounts::negotiation",
    "services::files::read",
    "ssh::monitor",
    "ssh::processes",
    "services::files::local",
    "plugins::files::content",
    "platform::regular_file",
    "preview::",
    "plugins::api::domains::files::text",
    "logs::read",
    "automation::domains::logging",
    "automation::domains::hosts",
    "automation::domains::forwarding",
    "automation::runtime",
    "services::settings",
    "automation::domains::preferences",
    "settings_profiles",
    "local_editor",
    ...(mac ? ["mac_mount_device_reports_existing_filesystem_and_rejects_missing_path"] : []),
    "platform::file_ops",
    "local_move",
    ...(mac ? [] : ["local_directory_move"]),
    "move_verification",
    ...(mac
      ? ["backup_cleanup_preserves", "local_transfer_commit_preserves", "transfer_artifact_"]
      : ["platform::guarded_file", "guarded_backup", "owned_backup_recovery"]),
    "interrupted_move",
    "ssh::files::native_save",
    "storage::tests",
    "storage::ownership::",
    "db::startup_tests",
  ];
}

if (["platform", "run", "ignored"].includes(process.argv[2])) {
  const executable = libraryTestExecutable(readFileSync(process.argv[3], "utf8"));
  const filters =
    process.argv[2] === "platform" ? platformFilters(process.platform) : process.argv.slice(4);
  if (!filters.length) throw new Error("Pass platform test filters");
  for (const filter of filters) {
    console.log(`::group::${filter}`);
    const result = spawnSync(
      executable,
      [filter, ...(process.argv[2] === "ignored" ? ["--ignored", "--exact"] : [])],
      { stdio: "inherit", cwd: fileURLToPath(new URL("../../../src-tauri/", import.meta.url)) },
    );
    console.log("::endgroup::");
    if (result.error) throw result.error;
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      break;
    }
  }
}
