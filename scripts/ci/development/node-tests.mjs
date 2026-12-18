import { readdirSync } from "node:fs";
import { join } from "node:path";

export const recursiveNodeRunner = "node scripts/ci/development/run-node-tests.mjs";

export function recursiveNodeTargets(command) {
  if (!command.startsWith(`${recursiveNodeRunner} `)) return null;
  const targets = command.slice(recursiveNodeRunner.length + 1).split(" ");
  if (!targets.every((target) => /^[\w-]+(?:\/[\w-]+)*$/.test(target))) return null;
  return targets;
}

export function discoverNodeTests(root, targets) {
  const tests = new Set();
  function visit(directory) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && entry.name.endsWith(".test.mjs")) tests.add(path);
    }
  }
  for (const target of targets) visit(target);
  return [...tests].sort();
}

export function nodeTestSelected(command, path, discover) {
  const targets = recursiveNodeTargets(command);
  if (targets) return discover(targets).includes(path);
  const flatTarget = path.replace(/[^/]+$/, "*.test.mjs");
  return (
    path.endsWith(".test.mjs") &&
    (command === `node --test ${flatTarget}` || command === `node --test ${path}`)
  );
}
