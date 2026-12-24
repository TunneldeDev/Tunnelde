import { load } from "js-yaml";
import ts from "typescript";
import { fileURLToPath } from "node:url";
import { discoverNodeTests, nodeTestSelected } from "./node-tests.mjs";

const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));

export const ciPath = ".github/workflows/ci.yml";
export const stableRulesets = [".github/dev-ruleset.json", ".github/main-ruleset.json"];
const unconditionalJob = "github.event_name != 'pull_request' || !github.event.pull_request.draft";
const requiredGroups = [
  { id: "web", name: "Web", output: "web", secondary: "web-tests" },
  { id: "rust", name: "Rust", output: "native", secondary: "rust-debugger" },
];
const shardedVitest = "pnpm exec vitest run --shard=${{ matrix.shard }}";
const runnerKinds = new Set(["script", "vitest", "node-test", "cargo", "ignored-cargo"]);

function isRelative(path) {
  return (
    typeof path === "string" &&
    /^[\w./-]+$/.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== "..")
  );
}

function hasActiveCallback(args) {
  const callback = args.at(-1);
  if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)))
    return false;
  if (ts.isBlock(callback.body) && !callback.body.statements.length) return false;
  if (args.length === 2) return true;
  const options = args[1];
  return (
    args.length === 3 &&
    ts.isObjectLiteralExpression(options) &&
    options.properties.every(
      (property) =>
        ts.isPropertyAssignment(property) &&
        (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
        (!/^(only|skip|todo)$/.test(property.name.text) ||
          property.initializer.kind === ts.SyntaxKind.FalseKeyword),
    )
  );
}

// Return only named tests declared with an active static call. Conditional cases
// and skipped/only suites cannot be declared as standing enforcement evidence.
export function javascriptCases(path, contents) {
  const source = ts.createSourceFile(path, contents, ts.ScriptTarget.Latest, true);
  const names = new Set();
  function visit(node, blocked = false) {
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) return;
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      let base = callee;
      while (ts.isCallExpression(base)) base = base.expression;
      if (
        ts.isPropertyAccessExpression(base) &&
        /^(it|test|describe|suite)$/.test(base.expression.getText(source)) &&
        !(
          base.name.text === "each" &&
          ts.isCallExpression(callee) &&
          callee.arguments[0] &&
          ts.isArrayLiteralExpression(callee.arguments[0]) &&
          callee.arguments[0].elements.length
        )
      )
        blocked = true;
      const first = node.arguments[0];
      if (
        !blocked &&
        ts.isIdentifier(callee) &&
        (callee.text === "it" || callee.text === "test") &&
        first &&
        hasActiveCallback(node.arguments) &&
        (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))
      ) {
        names.add(first.text);
      }
    }
    ts.forEachChild(node, (child) => {
      visit(child, blocked);
    });
  }
  visit(source);
  return names;
}

function rustCases(contents, ignored) {
  const names = new Set();
  for (const match of contents.matchAll(
    /((?:^\s*#\[[^\n]+\][ \t]*\n)+)[ \t]*(?:async )?fn (\w+)\(/gm,
  )) {
    if (
      /#\[(?:\w+::)*test(?:\(|\])/.test(match[1]) &&
      ignored === /#\[ignore(?:\s|=|\])/.test(match[1])
    ) {
      names.add(match[2]);
    }
  }
  return names;
}

function requiredContext(config, name) {
  return (
    config.enforcement === "active" &&
    config.rules?.some(
      (rule) =>
        rule.type === "required_status_checks" &&
        rule.parameters?.required_status_checks?.some(
          (status) => status.context === name && status.integration_id === 15368,
        ),
    )
  );
}

function isSelectedRequiredJob(workflow, jobId, protections) {
  const group = requiredGroups.find(({ id, secondary }) => id === jobId || secondary === jobId);
  if (!group) return false;
  const { id, name, output, secondary } = group;
  const job = workflow.jobs?.[jobId];
  const summary = workflow.jobs?.[`required-${id}`];
  const step = summary?.steps?.find((candidate) => candidate.env?.SELECTED);
  const checks = [
    'test "$CHANGES" = success',
    'if [ "$LIMITED" = true ] && [ "$SELECTED" = false ]; then',
    'test "$RESULT" = skipped',
    'test "$SECONDARY" = skipped',
    "exit 0",
    "fi",
    'test "$SELECTED" = true',
    'test "$RESULT" = success',
    'test "$SECONDARY" = success',
  ];
  return Boolean(
    job?.needs === "changes" &&
    job.if === `needs.changes.outputs.${output} == 'true'` &&
    summary?.name === name &&
    summary.if === "always() && github.event_name != 'push' && !github.event.pull_request.draft" &&
    !summary["continue-on-error"] &&
    [id, secondary, "changes"].every((dep) => summary.needs?.includes(dep)) &&
    protections.every((protection) => requiredContext(protection, name)) &&
    step &&
    step.if === undefined &&
    !step["continue-on-error"] &&
    step.env.LIMITED === "${{ github.event_name == 'pull_request' && github.base_ref == 'dev' }}" &&
    step.env.CHANGES === "${{ needs.changes.result }}" &&
    step.env.SELECTED === `\${{ needs.changes.outputs.${output} }}` &&
    step.env.RESULT === `\${{ needs.${id}.result }}` &&
    step.env.SECONDARY === `\${{ needs.${secondary}.result }}` &&
    shellLines(step.run).filter(Boolean).join("\n") === checks.join("\n"),
  );
}

function completeVitestMatrix(job) {
  const matrix = job?.strategy?.matrix;
  const shards = matrix?.shard;
  return (
    Array.isArray(shards) &&
    shards.length > 0 &&
    !matrix.exclude &&
    !matrix.include &&
    shards.every((_, i) => shards.includes(`${i + 1}/${shards.length}`))
  );
}

function expandPackageScripts(command, scripts, seen = new Set()) {
  const commands = [];
  for (const part of command.split(" && ").map((line) => line.trim())) {
    const match = /^pnpm ([\w:-]+)$/.exec(part);
    const name = match?.[1];
    const script = name ? scripts[name] : undefined;
    if (!name || !script) {
      commands.push(part);
      continue;
    }
    if (seen.has(name)) throw new Error(`cyclic package script ${name}`);
    commands.push(...expandPackageScripts(script, scripts, new Set([...seen, name])).split(" && "));
  }
  return commands.join(" && ");
}

function packageScriptSelected(command, path, discover) {
  return command
    .split(" && ")
    .map((part) => part.trim())
    .some((part) => {
      if (part === "vitest run") return /^tests\/.+\.test\.tsx?$/.test(path);
      if (part.startsWith("vitest run ")) return part.split(/\s+/).includes(path);
      if (part.startsWith("node scripts/ci/development/run-node-tests.mjs ")) {
        return nodeTestSelected(part, path, discover);
      }
      if (part.startsWith("node --test ")) {
        const flatTarget = path.replace(/[^/]+$/, "*.test.mjs");
        return (
          path.endsWith(".test.mjs") &&
          (part === `node --test ${flatTarget}` || part === `node --test ${path}`)
        );
      }
      return part.split(/\s+/).includes(path);
    });
}

function shellLines(script) {
  return typeof script === "string" ? script.split("\n").map((line) => line.trim()) : [];
}

function runsOnBothBranches(workflow) {
  const trigger = workflow.on?.pull_request;
  return (
    trigger?.branches?.includes("dev") &&
    trigger?.branches?.includes("main") &&
    ["opened", "synchronize", "reopened", "ready_for_review"].every((event) =>
      trigger.types?.includes(event),
    )
  );
}

export function createEvidenceValidator(
  read,
  runners,
  fail,
  discover = (targets) => discoverNodeTests(repositoryRoot, targets),
) {
  const packageJson = JSON.parse(read("package.json"));
  const workflow = load(read(ciPath));
  const protections = stableRulesets.map((path) => JSON.parse(read(path)));
  const active = new Map();
  const cache = new Map();

  for (const [id, runner] of Object.entries(runners)) {
    const job = workflow.jobs?.[runner.job];
    const steps = job?.steps?.filter((step) => step.name === runner.step) ?? [];
    const [step] = steps;
    const lines = shellLines(step?.run);
    if (
      !runnerKinds.has(runner.kind) ||
      !runsOnBothBranches(workflow) ||
      !job ||
      (runner.command === shardedVitest && !completeVitestMatrix(job)) ||
      !(
        isSelectedRequiredJob(workflow, runner.job, protections) ||
        (protections.every((protection) => requiredContext(protection, job.name)) &&
          (job.if === undefined || job.if === unconditionalJob))
      ) ||
      job["continue-on-error"] ||
      job.defaults?.run?.["working-directory"] ||
      steps.length !== 1 ||
      step.if !== undefined ||
      step["continue-on-error"] ||
      step["working-directory"] ||
      !lines.includes(runner.command) ||
      lines.some((line) =>
        /^(?:if|case|for|while|until|function|exit|return|set|cd)\b|\|\|/.test(line),
      )
    ) {
      fail(`runner ${id}: not an unconditional command in a job required by both branches`);
      continue;
    }
    const script = /^pnpm ([\w:-]+)$/.exec(runner.command)?.[1];
    const scriptCommand = script ? packageJson.scripts?.[script] : runner.command;
    if (!scriptCommand || (script && runner.expandsTo !== scriptCommand)) {
      fail(`runner ${id}: package script no longer runs the registered command`);
      continue;
    }
    const command = script
      ? expandPackageScripts(scriptCommand, packageJson.scripts ?? {})
      : scriptCommand;
    // Only the complete set of shards selects the entire frontend suite.
    active.set(id, { ...runner, command: command === shardedVitest ? "vitest run" : command });
  }

  function selected(runner, path) {
    const { command, kind } = runner;
    if (kind === "script" || kind === "vitest")
      return packageScriptSelected(command, path, discover);
    if (kind === "node-test") {
      return packageScriptSelected(command, path, discover);
    }
    const rustPath = /^src-tauri\/(src|tests)\/.+\.rs$/.test(path);
    if (kind === "ignored-cargo") {
      return (
        rustPath &&
        /(?:^| )cargo test (?:--locked )?--manifest-path src-tauri\/Cargo.toml (?:--lib )?\w+ -- --ignored$/.test(
          command,
        )
      );
    }
    return (
      rustPath &&
      (command === "cargo test --manifest-path src-tauri/Cargo.toml" ||
        (path.startsWith("src-tauri/src/debugger/") &&
          command ===
            "cargo test --locked --manifest-path src-tauri/Cargo.toml --features debugger --lib debugger::"))
    );
  }

  return ({ runner: id, path, cases }, label) => {
    const runner = active.get(id);
    if (!runner || !isRelative(path) || !selected(runner, path)) {
      fail(`${label}: ${path} is not selected by required runner ${id}`);
      return;
    }
    try {
      const key = `${runner.kind}:${path}`;
      if (!cache.has(key)) {
        const contents = read(path);
        if (!contents.trim()) throw new Error("empty evidence file");
        cache.set(
          key,
          runner.kind.endsWith("cargo")
            ? rustCases(contents, runner.kind === "ignored-cargo")
            : runner.kind === "vitest" || runner.kind === "node-test"
              ? javascriptCases(path, contents)
              : null,
        );
      }
      const declared = cache.get(key);
      if (declared) {
        if (!Array.isArray(cases) || !cases.length)
          throw new Error("register at least one named test case");
        for (const name of cases) {
          if (
            runner.kind === "ignored-cargo" &&
            !runner.command.endsWith(` ${name} -- --ignored`)
          ) {
            fail(`${label}: the ignored case ${name} is not explicitly selected by ${id}`);
          }
          if (!declared.has(name))
            fail(`${label}: ${path} has no active test case ${JSON.stringify(name)}`);
        }
      } else if (cases !== undefined)
        throw new Error("only a test runner can reference named cases");
    } catch (error) {
      fail(`${label}: ${path}: ${error.message}`);
    }
  };
}
