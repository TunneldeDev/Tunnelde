import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export function readStylesheet(path: string): string {
  const filename = resolve(path);
  return readFileSync(filename, "utf8").replace(
    /@import\s+["'](\.[^"']+)["'];/g,
    (_, imported: string) => readStylesheet(resolve(dirname(filename), imported)),
  );
}
