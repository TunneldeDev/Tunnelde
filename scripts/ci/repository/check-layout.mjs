import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fromMarkdown } from "mdast-util-from-markdown";

export const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));
export const layout = JSON.parse(readFileSync(new URL("./layout.json", import.meta.url), "utf8"));

export function layoutFailures(paths, contract = layout, read) {
  const files = new Set(paths);
  const directories = new Set();
  for (const path of files) {
    for (let directory = dirname(path); directory !== "."; directory = dirname(directory))
      directories.add(directory);
  }
  const failures = [];
  for (const [old, destination] of Object.entries({ ...contract.retired, ...contract.incoming })) {
    if (files.has(old)) failures.push(`${old}: retired path belongs at ${destination}`);
  }
  for (const [old, destination] of Object.entries(contract.retired)) {
    if (!files.has(destination)) failures.push(`${old}: missing migrated file ${destination}`);
  }
  for (const [scope, allowed] of Object.entries(contract.scopes)) {
    for (const path of files) {
      if (scope !== "." && !path.startsWith(`${scope}/`)) continue;
      const tail = scope === "." ? path : path.slice(scope.length + 1);
      const [child] = tail.split("/");
      if (tail.includes("/")) {
        if (!allowed.directories.includes(child))
          failures.push(`${path}: misplaced responsibility under ${scope}`);
      } else if (!allowed.files[child]?.trim()) {
        failures.push(`${path}: flat file requires an explicit cohesive-module exception`);
      }
    }
  }
  for (const [test, owner] of Object.entries(contract.testOwners)) {
    if (!files.has(test) || !files.has(owner)) {
      failures.push(`${test}: missing test or production owner ${owner}`);
    } else if (dirname(test) !== dirname(owner).replace(/^src\//, "tests/")) {
      failures.push(`${test}: test must mirror owner ${owner}`);
    }
  }
  for (const path of files) {
    if (!/^tests\/(app|components|debugger|features|lib|store)\//.test(path)) continue;
    const sourceDirectory = dirname(path).replace(/^tests\//, "src/");
    if (!directories.has(sourceDirectory))
      failures.push(`${path}: test directory has no source owner ${sourceDirectory}`);
  }
  for (const [path, digest] of Object.entries(contract.immutableFixtures)) {
    if (!files.has(path)) failures.push(`${path}: missing historical fixture`);
    else if (read && createHash("sha256").update(read(path)).digest("hex") !== digest)
      failures.push(`${path}: historical fixture bytes changed`);
  }
  for (const [path, reason] of Object.entries(contract.exceptions)) {
    if (!reason.trim()) failures.push(`${path}: exception requires a justification`);
  }
  return failures;
}

export function localMarkdownLinkFailures(paths, read) {
  const available = new Set(paths);
  for (const path of paths) {
    for (let directory = dirname(path); directory !== "."; directory = dirname(directory))
      available.add(directory);
  }
  const failures = [];
  for (const path of paths) {
    if (!path.endsWith(".md") || /^(tests\/fixtures|src-tauri\/vendor|\.tmp)\//.test(path))
      continue;
    function visit(node) {
      if (node.type === "link" || node.type === "image" || node.type === "definition") {
        const target = node.url.split(/[?#]/)[0];
        if (target && !/^(?:[\w+.-]+:|\/\/)/.test(target)) {
          const decoded = decodeURIComponent(target);
          const destination = resolve(repositoryRoot, dirname(path), decoded);
          if (!available.has(relative(repositoryRoot, destination)))
            failures.push(`${path}:${node.position.start.line}: missing local link ${node.url}`);
        }
      }
      for (const child of node.children ?? []) visit(child);
    }
    visit(fromMarkdown(read(path).toString()));
  }
  return failures;
}

export function checkRepositoryLayout(root = repositoryRoot) {
  const paths = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    {
      cwd: root,
      encoding: "utf8",
    },
  )
    .split("\0")
    .filter((path) => path && existsSync(join(root, path)));
  const read = (path) => readFileSync(join(root, path));
  return [...layoutFailures(paths, layout, read), ...localMarkdownLinkFailures(paths, read)];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const failures = checkRepositoryLayout();
  for (const failure of failures) console.error(`[layout] ${failure}`);
  if (failures.length) process.exitCode = 1;
  else
    console.log(
      `[layout] ${Object.keys(layout.retired).length} migrations and source ownership checked`,
    );
}
