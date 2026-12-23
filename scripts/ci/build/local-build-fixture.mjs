import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERSION_PATHS, versionContents } from "../../release/metadata/version-files.mjs";

export function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "tunnelde local '&-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, content) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const read = (path) => readFileSync(join(root, path), "utf8");
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  write(".gitignore", ".tmp/\nnode_modules/\ndist/\n");
  write("package.json", '{"name":"tunnelde","version":"0.26.1","private":true}\r\n');
  write(
    "src-tauri/tauri.conf.json",
    '{"version":"0.26.1","bundle":{"createUpdaterArtifacts":true}}\r\n',
  );
  write(
    "src-tauri/Cargo.toml",
    '[package]\r\nname = "tunnelde"\r\nversion = "0.26.1"\r\n\r\n[dependencies]\r\nother = "1.0.0"\r\n',
  );
  write(
    "src-tauri/Cargo.lock",
    'version = 4\r\n\r\n[[package]]\r\nname = "other"\r\nversion = "1.0.0"\r\n\r\n[[package]]\r\nname = "tunnelde"\r\nversion = "0.26.1"\r\n',
  );
  git("init", "--quiet");
  const commit = () => {
    git("add", ".");
    git(
      "-c",
      "user.name=Local build test",
      "-c",
      "user.email=local@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "-m",
      "test: build fixture",
    );
    return git("rev-parse", "HEAD");
  };
  const head = commit();
  const contents = () => Object.fromEntries(VERSION_PATHS.map((path) => [path, read(path)]));
  const upstream = (version) => {
    for (const [path, content] of Object.entries(versionContents(contents(), version)))
      write(path, content);
    git("update-ref", "refs/remotes/upstream/main", commit());
    git("checkout", "--quiet", "--detach", head);
  };
  return { root, read, write, git, contents, upstream };
}
