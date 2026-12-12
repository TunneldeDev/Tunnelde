# Optional native helper

[简体中文](../../../zh-cn/development/tooling/native-helper.md)

The optional `tunnelde-agent` executable is maintained in the independent
[TunneldeDev/Tunnelde-agent repository](https://github.com/TunneldeDev/Tunnelde-agent).
Its source history was extracted from this application's former `native-helpers/` directory.
It has its own versions, tests and releases; desktop releases do not rebuild or renumber it.
Ordinary SSH, SFTP, terminal, API chat and direct SSH agent execution do not require it.

For MCP stdio or advanced persistent remote supervisors, download the matching binary and
`SHA256SUMS` from that repository's releases. Verify SHA-256 before selecting the binary.
For remote execution, choose the remote machine's operating system and architecture.
On macOS and Linux, restore executable permission with `chmod +x <binary>`.
The helper contains no Node runtime and never authorizes use of an external runtime for you.

See the helper repository's [setup and compatibility guide](https://github.com/TunneldeDev/Tunnelde-agent/blob/main/README.en-us.md)
for MCP environment variables, supervisor deployment, build instructions and protocol policy.
Existing helper command arguments, runner records and protocol behavior are preserved by the
repository migration. Do not replace the executable used by a running supervisor.

The helper is absent from desktop installers and desktop release assets. Older desktop tags
still contain their historical helper source; those snapshots remain unchanged. Future helper
changes and bug reports belong in the independent repository.

<a id="rule-helper-negotiation"></a>

> !rule-id `helper-negotiation`
>
> Compare declared helper availability and admission receipts against pinned real helper binaries.
>
> - !check [helper-discovery](../../../../src-tauri/src/plugins/runners/capabilities/compatibility.rs)
>   - !case `current_selected_helper_discovery_matches_host_contract`
>
> - !check [helper-admission](../../../../src-tauri/src/plugins/runners/admission/tests.rs)
>   - !case `selected_helper_admission_protocol_matches_host_contract`

<a id="rule-real-platform-cache-and-helper"></a>

> !rule-id `real-platform-cache-and-helper`
>
> Do not claim that a local or simulated helper or debugger proves public installation, signing or availability on every platform.
>
> !manual-reason Those claims depend on the user system or a deployed external helper/artifact and cannot be proven by a checked-in fixture alone.
>
> !manual-acceptance Use the documented platform/runtime and actual helper artifact, inspect its identity and report unavailable target environments without claiming a pass.
