import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function testExecutable(output, target) {
  const kinds = target === "automation_cli" ? ["test"] : ["lib", "rlib"];
  const artifacts = output
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const tests = artifacts.filter(
    (artifact) =>
      artifact.reason === "compiler-artifact" &&
      artifact.profile?.test &&
      artifact.target?.kind?.some((kind) => kinds.includes(kind)) &&
      artifact.target.name === target &&
      artifact.executable,
  );
  if (tests.length !== 1) throw new Error(`Expected one test executable for ${target}`);
  return tests[0].executable;
}

export function platformFilters(platform) {
  if (platform !== "darwin" && platform !== "win32") throw new Error("Unsupported platform");
  // Linux runs the complete suite. Use a module only when it exercises native
  // behavior throughout. In mixed modules select the real host or filesystem case.
  return [
    // Host collectors, process environments, client launch and socket reuse.
    "samples_the_real_native_host_without_elevation",
    "actual_child_preserves_system_direct_and_authenticated_proxy_environment",
    "network_handoff_uses_client_specific_arguments_and_explicit_ports",
    "local_stop_returns_only_after_port_can_be_rebound",
    "detached_cleanup_cannot_cancel_a_new_listener_on_the_same_port",

    // Private files, handle sharing, metadata and atomic publication.
    "private_registration_never_places_a_capability_in_the_public_pointer",
    "mounted_target_must_exist_and_resolve_inside_root",
    "platform::regular_file::",
    "platform::file_ops::",
    "ssh::keys::keypair::",
    "managed_key_reference_reads_encrypted_content_and_cleans_failed_publication",
    "migration_protects_existing_managed_key_and_keeps_it_readable",
    "reads_do_not_block_a_live_log_writer",
    "replacement_truncation_rotation_and_missing_file_report_reset",
    "real_file_operations_preserve_create_new_listing_and_delete_semantics",
    "exported_unicode_paths_replace_complete_documents_and_round_trip",
    "directories_and_read_only_exports_are_rejected_without_mutation",
    "failed_write_never_truncates_an_existing_export_and_cleans_its_temporary",
    "readonly_original_and_special_paths_are_not_saved",
    "replaced_staging_is_neither_written_nor_cleaned_as_our_own",
    "rejects_format_only_change_during_staging",
    "ssh::files::local_editor::tests::cleanup::",
    "rejects_target_replacement_during_staging_even_when_bytes_match",
    "transfer::recovery::local_move_",
    "transfer::recovery::interrupted_move_",
    "move_verification_never_authorizes_path_deletion_of_replacements_or_open_writers",

    // Native locks, filesystem identity and recovery across processes.
    "storage::ownership::",
    "an_exclusive_writer_is_reported_without_resetting_or_reconfiguring_the_database",
    "future_schema_in_uncheckpointed_wal_is_read_before_granting_write_access",
    "non_regular_database_paths_are_rejected_without_touching_their_contents",
    "native_save_recovery_directory_moves_with_database_and_cannot_be_left_behind",
    "previously_loaded_authority_cannot_become_an_empty_first_run_after_invalidation",
    "actual_process_exit_retains_each_committed_boundary_and_rolls_back_partial_upgrade",
    "actual_process_death_preserves_",
    "forced_process_exit_preserves_each_checkpoint_and_rolls_back_uncommitted_change",
    ...(platform === "darwin"
      ? [
          "update::macos::",
          "mac_mount_device_reports_existing_filesystem_and_rejects_missing_path",
          "macos_collector_reads_real_processes_without_proc",
          "macos_guards_real_tree_and_rejects_changed_identity",
          "macos_resolves_real_executable_and_rejects_stale_identity",
          "launch_preserves_quoted_directory_and_command",
          "saved_clients_are_independent_and_reevaluated_before_launch",
          "settings_profiles::files::tests::unix_",
          "ssh::files::local_editor::tests::metadata::unix_",
          "directory_or_database_replacement_invalidates_the_original_connection",
          "ancestor_alias_is_resolved_but_the_selected_directory_link_is_rejected",
          "backup_cleanup_preserves_unix_objects_and_open_writers",
          "local_transfer_commit_preserves_a_destination_created_after_backup",
          "transfer_artifact_cleanup_preserves_a_partial_path_replaced_with_a_directory",
          "transfer_artifact_removal_preserves_replacement_directories",
        ]
      : [
          "windows_device_mapping_rejects_bad_inputs_and_reports_current_drive",
          "mounted_path_uses_components_and_rejects_cross_platform_escape",
          "windows_collector_reads_real_cim_processes",
          "actual_powershell_collector_",
          "native_premature_tls_eof_retries_the_selected_proxy_without_direct_fallback",
          "debugger::fixture::tests::paths_cannot_escape_fixture",
          "local_listing_reports_hidden_metadata_without_filtering_entries",
          "staging_names_remain_short_siblings_for_long_names_and_nested_paths",
          "ssh::files::local_editor::tests::metadata::windows_",
          "platform::guarded_file::",
          "ssh::files::local_move::",
          "ssh::files::local_directory_move::",
          "guarded_backup_cleanup_",
          "owned_backup_recovery_",
          "replacement_with_identical_bytes_is_never_resumed_or_deleted",
          "active_writers_and_pins_prevent_cleanup_until_their_handles_close",
        ]),
  ];
}

function checkPlatformFilters(list, filters) {
  const tests = list.split(/\r?\n/).filter((line) => line.endsWith(": test"));
  const missing = filters.filter((filter) => !tests.some((name) => name.includes(filter)));
  if (missing.length) throw new Error(`No platform tests matched: ${missing.join(", ")}`);
}

export function runTests(executable, mode, filters, spawn = spawnSync) {
  if (!filters.length) throw new Error("Pass platform test filters");
  const cwd = fileURLToPath(new URL("../../../src-tauri/", import.meta.url));
  // libtest unions filters in one process. Check the listing first because
  // libtest also exits successfully when a renamed test matches nothing.
  const flags = mode === "ignored" ? ["--ignored", "--exact"] : mode === "cli" ? ["--exact"] : [];
  if (mode !== "run") {
    const list = spawn(executable, ["--list", "--format", "terse", ...flags, ...filters], {
      cwd,
      encoding: "utf8",
    });
    if (list.error) throw list.error;
    if (list.status !== 0) throw new Error(`Cannot list platform tests: ${list.stderr}`);
    checkPlatformFilters(list.stdout, filters);
  }
  // The opt-in keyring fixtures need fresh process state.
  const isolated = mode === "ignored" || mode === "run";
  for (const group of isolated ? filters.map((filter) => [filter]) : [filters]) {
    const result = spawn(executable, [...group, ...flags], { stdio: "inherit", cwd });
    if (result.error) throw result.error;
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}

const mode = process.argv[2];
if (["platform", "cli", "run", "ignored"].includes(mode)) {
  const target = mode === "cli" ? "automation_cli" : "tunnelde_lib";
  const executable = testExecutable(readFileSync(process.argv[3], "utf8"), target);
  const filters = mode === "platform" ? platformFilters(process.platform) : process.argv.slice(4);
  process.exitCode = runTests(executable, mode, filters);
}
