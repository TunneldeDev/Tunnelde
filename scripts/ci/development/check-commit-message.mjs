import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateTitle } from "../../release/planning/validation.mjs";

export function validateCommitMessage(message) {
  const cleaned = execFileSync("git", ["stripspace", "--strip-comments"], {
    input: message,
    encoding: "utf8",
  });
  const subject = cleaned.split(/\r?\n/, 1)[0];
  validateTitle(subject);
  return subject;
}

export function validateCommitMessageFile(path) {
  return validateCommitMessage(readFileSync(path, "utf8"));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const path = process.argv[2];
    if (!path) throw new Error("Pass the commit message file path");
    validateCommitMessageFile(path);
  } catch (error) {
    console.error(`[commit-msg] ${error.message}`);
    process.exitCode = 1;
  }
}
