import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";

const MAX_LINES = 600;
const root = process.cwd();
const extensions = new Set([".rs", ".ts", ".tsx", ".js", ".mjs", ".py", ".css"]);
const ignored = new Set([".git", ".tmp", "coverage", "dist", "node_modules", "target", "vendor"]);

const offenders = [];

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!ignored.has(entry.name)) walk(join(directory, entry.name));
      continue;
    }
    if (!entry.isFile() || !extensions.has(extname(entry.name))) continue;

    const path = join(directory, entry.name);
    const source = readFileSync(path, "utf8");
    const lines = source ? source.split("\n").length - Number(source.endsWith("\n")) : 0;
    if (lines > MAX_LINES) offenders.push({ path: relative(root, path), lines });
  }
}

walk(root);

if (offenders.length) {
  offenders.sort((left, right) => right.lines - left.lines);
  for (const file of offenders) {
    console.error(`${file.lines.toString().padStart(5)} ${file.path}`);
  }
  console.error(`\n${offenders.length} file(s) exceed the ${MAX_LINES}-line limit.`);
  process.exit(1);
}

console.log(`All source and test files stay within ${MAX_LINES} lines.`);
