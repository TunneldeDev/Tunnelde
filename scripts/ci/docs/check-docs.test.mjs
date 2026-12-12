import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { documentationPolicyViolations } from "./documentation-policy.mjs";

test("rejects personal developer prescriptions across Markdown wrapping and languages", () => {
  const privatePath = ["", "Users", "fixture", "project"].join("/");
  for (const text of [
    "Coding subagents may use only `preferred-model`.",
    "> Coding **subagents** may use\n> only `preferred-model`.",
    "- 编码 subagent 只可使用\n  `preferred-model`。",
    "Coding agents must use `preferred-model`.",
    "The coordinating reviewer remains responsible for review and release.",
    "协调审查者对审查、合并和发布负责。",
    "Publish a beta after roughly one to three coherent features.",
    "约完成一至三个连贯功能发布一次 beta。",
    `Use the personal checkout at ${privatePath}.`,
  ]) {
    assert.ok(documentationPolicyViolations(text).length, text);
  }
});

test("accepts project requirements product examples and optional recommendations", () => {
  for (const text of [
    "Run Node.js 24 for the supported build toolchain.",
    "The chat plugin supports DeepSeek and OpenAI models.",
    "You may use coding subagents with a model of your choice.",
    "Optional recommendation: use a faster coding model for small edits.",
    "可选建议：按个人需要选择编辑器与模型。",
    "Maintainers review pull requests before release.",
    "Use isolated branches or worktrees when useful for concurrent changes.",
    "Model choices and agent assignments belong in local configuration.",
    '```json\n{"model":"example-model"}\n```',
    "Copyright Example Contributor.",
  ]) {
    assert.deepEqual(documentationPolicyViolations(text), [], text);
  }
});

test("documentation gate scans authored guidance and propagates violations", async () => {
  const root = await mkdtemp(join(tmpdir(), "tunnelde-documentation-policy-"));
  const checker = fileURLToPath(new URL("./check-docs.mjs", import.meta.url));
  try {
    for (const path of [
      "docs/en-us/development/README.md",
      "docs/zh-cn/development/README.md",
      "AGENTS.md",
    ]) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), "Project guidance.\n");
    }
    execFileSync("git", ["init", "--quiet", root]);
    execFileSync("git", ["add", "."], { cwd: root });
    const check = () =>
      spawnSync(process.execPath, [checker, "--root", root], { encoding: "utf8" });
    assert.equal(check().status, 0);
    await writeFile(join(root, "AGENTS.md"), "> Coding subagents may use only `fixed-model`.\n");
    const rejected = check();
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /AGENTS\.md:1: personal coding-model restriction/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
