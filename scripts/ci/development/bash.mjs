import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";

// Git for Windows ships Bash alongside its shell. The system bash.exe can launch
// WSL, which does not inherit the Windows paths and variables used by these tests.
function gitBash() {
  const shell = execFileSync("git", ["var", "GIT_SHELL_PATH"], { encoding: "utf8" }).trim();
  return join(dirname(shell), "bash.exe");
}

export const bash = process.platform === "win32" ? gitBash() : "bash";
