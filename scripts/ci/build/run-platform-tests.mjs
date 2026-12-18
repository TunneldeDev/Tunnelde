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

if (["run", "ignored"].includes(process.argv[2])) {
  const executable = libraryTestExecutable(readFileSync(process.argv[3], "utf8"));
  const filters = process.argv.slice(4);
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
