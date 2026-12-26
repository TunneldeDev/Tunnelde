import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const supportedArchitectures = new Set(["arm64", "x86_64"]);

export function assertMachOArchitecture(description, expectedArchitecture) {
  if (!supportedArchitectures.has(expectedArchitecture)) {
    throw new Error(`Unsupported macOS architecture: ${expectedArchitecture}`);
  }

  const expectedDescription = `Mach-O 64-bit ${expectedArchitecture} executable`;
  if (!description.includes(expectedDescription)) {
    throw new Error(`Expected ${expectedArchitecture} Mach-O executable, got ${description}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [executable, expectedArchitecture] = process.argv.slice(2);
  if (!executable || !expectedArchitecture) {
    throw new Error("Usage: macos-architecture.mjs <executable> <arm64|x86_64>");
  }

  const description = execFileSync("file", ["--brief", executable], { encoding: "utf8" }).trim();
  assertMachOArchitecture(description, expectedArchitecture);
}
