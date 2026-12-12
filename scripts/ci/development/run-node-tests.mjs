import { spawnSync } from "node:child_process";
import { discoverNodeTests, recursiveNodeRunner, recursiveNodeTargets } from "./node-tests.mjs";

const targets = recursiveNodeTargets(`${recursiveNodeRunner} ${process.argv.slice(2).join(" ")}`);
if (!targets) throw new Error("Pass repository-relative test directories");
const tests = discoverNodeTests(process.cwd(), targets);
if (!tests.length) throw new Error("No Node tests found in the requested directories");
const result = spawnSync(process.execPath, ["--test", "--test-concurrency=2", ...tests], {
  stdio: "inherit",
  env: { ...process.env, NODE_TEST_CONTEXT: undefined },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
