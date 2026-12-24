import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Web tests and generators consume contracts owned by these native modules.
const sharedNativeDirectories = [
  "src-tauri/src/platform/locale/",
  "src-tauri/src/platform/panel_windows/actions/settings/",
  "src-tauri/src/platform/tray/",
  "src-tauri/src/services/settings/preferences/mapping/",
  "src-tauri/src/settings_profiles/",
];

function suites(path) {
  // Embedded resources and generated contracts have consumers on both sides.
  if (
    /^(src\/(app\/plugins|lib|store|debugger|i18n\/native)\/|src\/i18n\/locales\.json$)/.test(
      path,
    ) ||
    /^(tests\/(fixtures|app\/plugins)|scripts\/(contracts|ci\/(contracts|build|dependencies|linux)))\//.test(
      path,
    ) ||
    /^src-tauri\/(src\/.*\.json|[^/]+\.(json|json5|toml|lock))$/.test(path) ||
    path.startsWith("assets/brand/") ||
    sharedNativeDirectories.some((directory) => path.startsWith(directory))
  )
    return "both";
  if (/^(src-tauri|\.cargo)\//.test(path)) return "native";
  if (
    /^(src|tests|docs|\.agents|scripts\/(qa|release|ci\/(docs|development|repository)))\//.test(
      path,
    ) ||
    /^[^/]+\.md$/.test(path)
  )
    return "web";
  // Include both suites for shared configuration and unclassified changes.
  return "both";
}

export function selectChecks(event, base, paths) {
  const push = event === "push";
  const full = !push && !(event === "pull_request" && base === "dev");
  const selected = paths.map(suites);
  return {
    web: !push && (full || !selected.length || selected.some((suite) => suite !== "native")),
    native: !push && (full || !selected.length || selected.some((suite) => suite !== "web")),
    platform: full,
    node_cache:
      push &&
      paths.some((path) =>
        /^(pnpm-lock\.yaml$|\.npmrc$|\.github\/actions\/setup-node\/)/.test(path),
      ),
    rust_cache:
      push &&
      paths.some((path) =>
        /^(src-tauri\/(Cargo\.(lock|toml)$|vendor\/)|\.cargo\/|rust-toolchain(\.toml)?$|\.github\/actions\/setup-rust\/|scripts\/ci\/linux\/)/.test(
          path,
        ),
      ),
  };
}

// Compare the tested merge tree with its base, including deleted and renamed paths.
// A multi-commit dev push can start before the shallow checkout's first parent.
export function changedPaths(env, git) {
  const { GITHUB_EVENT_NAME: event, GITHUB_BASE_REF: base, SOURCE_SHA: source } = env;
  if (!/^[a-f0-9]{40}$/.test(source) || git("rev-parse", "HEAD").trim() !== source)
    throw new Error("CI checkout does not match the selected source");
  const push = event === "push";
  if (!push && !(event === "pull_request" && base === "dev")) return [];
  const before = push ? env.BEFORE : env.BASE_SHA;
  if (!/^[a-f0-9]{40}$/.test(before) || /^0+$/.test(before))
    throw new Error("Missing comparison commit");
  if (git("rev-parse", "HEAD^1").trim() !== before) {
    if (!push) return []; // Unexpected merge base. Run both Linux suites.
    git("fetch", "--no-tags", "--depth=1", "origin", before);
  }
  return git("diff", "--name-only", "--no-renames", "-z", before, source, "--")
    .split("\0")
    .filter(Boolean);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = changedPaths(process.env, (...args) =>
    execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }),
  );
  const { GITHUB_EVENT_NAME, GITHUB_BASE_REF, GITHUB_OUTPUT } = process.env;
  const checks = selectChecks(GITHUB_EVENT_NAME, GITHUB_BASE_REF, paths);
  for (const [key, value] of Object.entries(checks))
    appendFileSync(GITHUB_OUTPUT, `${key}=${value}\n`);
  console.log(checks);
}
