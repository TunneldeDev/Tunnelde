import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkDevelopmentRules } from "./check-dev-rules.mjs";
import { buildDevelopmentInventory } from "./development-rule-inventory.mjs";
import { documentSections } from "./development-rule-sources.mjs";
import { ciPath, stableRulesets } from "./development-rule-evidence.mjs";
import { recursiveNodeRunner } from "./node-tests.mjs";

const english = "docs/en-us/development/rules.md";
const chinese = "docs/zh-cn/development/rules.md";
const testPath = "scripts/ci/development/ownership.test.mjs";
const command = "node --test scripts/ci/development/*.test.mjs";

function fixture() {
  const { inventory } = buildDevelopmentInventory({
    [english]:
      '# Ownership\n\n<a id="rule-owner-only"></a>\n\n> !rule-id `owner-only`\n>\n> A stale caller may not write.\n>\n> - !check [node-ci](../../../scripts/ci/development/ownership.test.mjs)\n>   - !case `rejects stale callers`\n',
    [chinese]:
      '# 所有权\n\n只有所有者可写。\n\n<a id="rule-owner-only"></a>\n\n> !rule-id `owner-only`\n>\n> !evidence [检查依据](../../en-us/development/rules.md#rule-owner-only)\n',
  });
  const rules = inventory.rules;
  const runners = { "node-ci": { job: "web", step: "Test CI", kind: "node-test", command } };
  const protection = {
    enforcement: "active",
    rules: [
      {
        type: "required_status_checks",
        parameters: { required_status_checks: [{ context: "Web", integration_id: 15368 }] },
      },
    ],
  };
  const ci = `on:
  pull_request:
    branches: [main, dev]
    types: [opened, synchronize, reopened, ready_for_review]
jobs:
  changes:
    outputs:
      web: \${{ steps.filter.outputs.web }}
    steps:
      - id: filter
        run: echo
  web:
    name: Web checks
    needs: changes
    if: needs.changes.outputs.web == 'true'
    steps:
      - name: Test CI
        run: ${command}
  web-tests:
    needs: changes
    if: needs.changes.outputs.web == 'true'
    strategy:
      matrix:
        shard: ["1/2", "2/2"]
    steps:
      - name: Frontend tests
        run: pnpm exec vitest run --shard=\${{ matrix.shard }}
  required-web:
    name: Web
    needs: [changes, web, web-tests]
    if: always() && github.event_name != 'push' && !github.event.pull_request.draft
    steps:
      - name: Require web checks when selected
        env:
          LIMITED: \${{ github.event_name == 'pull_request' && github.base_ref == 'dev' }}
          CHANGES: \${{ needs.changes.result }}
          SELECTED: \${{ needs.changes.outputs.web }}
          RESULT: \${{ needs.web.result }}
          SECONDARY: \${{ needs.web-tests.result }}
        run: |
          test "$CHANGES" = success
          if [ "$LIMITED" = true ] && [ "$SELECTED" = false ]; then
            test "$RESULT" = skipped
            test "$SECONDARY" = skipped
            exit 0
          fi
          test "$SELECTED" = true
          test "$RESULT" = success
          test "$SECONDARY" = success
`;
  const files = new Map([
    ["package.json", "{}"],
    [ciPath, ci],
    ...stableRulesets.map((path) => [path, JSON.stringify(protection)]),
    [testPath, 'test("rejects stale callers", () => { throw new Error("test fixture"); });'],
  ]);
  const read = (path) => {
    if (!files.has(path)) throw new Error("missing file");
    return files.get(path);
  };
  return { inventory, rules, runners, read, files };
}

function rejects(setup, expected) {
  assert.match(checkDevelopmentRules(setup).join("\n"), expected);
}

test("accepts a bilingual rule with a case selected by blocking CI", () => {
  assert.deepEqual(checkDevelopmentRules(fixture()), []);
});

test("extracts Markdown sections without interpreting headings in code or quotes", () => {
  const markdown =
    "Title\n=====\n\n```md\n# Not a section\n```\n\n> ## Not one either\n\n## API\n\n### Error\n## API\n### Error\n";
  assert.deepEqual(
    documentSections(markdown).map(({ heading }) => heading),
    ["Title", "Title › API", "Title › API › Error", "Title › API [2]", "Title › API [2] › Error"],
  );
  assert.deepEqual(documentSections(markdown.replaceAll("\n", "\r\n")), documentSections(markdown));
});

test("accepts ordinary sections and rejects malformed rule definitions", () => {
  const setup = fixture();
  setup.inventory.documents[english].sections.push({ heading: "Ownership › Background", line: 20 });
  assert.deepEqual(checkDevelopmentRules(setup), []);
  const parsed = buildDevelopmentInventory({
    [english]: "# Rules\n\n> !rule-id `Invalid ID`\n>\n> !unknown `value`\n",
  });
  assert.match(parsed.failures.join("\n"), /valid inline-code rule ID/);
});

test("requires corresponding sources in both languages", () => {
  const setup = fixture();
  delete setup.rules["owner-only"].sources["zh-cn"];
  rejects(setup, /missing rule source in zh-cn/);
});

test("rejects missing evidence and a named test that is only skipped", () => {
  const setup = fixture();
  setup.files.delete(testPath);
  rejects(setup, /missing file/);
  setup.files.set(
    testPath,
    'describe.skip("ownership", () => { test("rejects stale callers", () => {}); });',
  );
  rejects(setup, /no active test case/);
  setup.files.set(
    testPath,
    'describe.skipIf(true)("ownership", () => { test("rejects stale callers", () => {}); });',
  );
  rejects(setup, /no active test case/);
  setup.files.set(testPath, 'test.todo("rejects stale callers");');
  rejects(setup, /no active test case/);
  setup.files.set(testPath, 'test("rejects stale callers", () => {});');
  rejects(setup, /no active test case/);
  setup.files.set(
    testPath,
    'test("rejects stale callers", { skip: true }, () => { throw new Error(); });',
  );
  rejects(setup, /no active test case/);
});

test("rejects cases outside the CI test target and steps that cannot block both branches", () => {
  const setup = fixture();
  setup.rules["owner-only"].checks[0].path = "tests/outside.test.mjs";
  rejects(setup, /not selected by required runner/);
  const original = setup.files.get(ciPath);
  for (const change of [
    (ci) => ci.replace(command, "echo skipped"),
    (ci) => ci.replace("- name: Test CI", "- name: Test CI\n        continue-on-error: true"),
    (ci) => ci.replace("- name: Test CI", "- name: Test CI\n        if: false"),
    (ci) => ci.replace("[main, dev]", "[dev]"),
  ]) {
    setup.files.set(ciPath, change(original));
    rejects(setup, /not an unconditional command in a job required by both branches/);
  }
  setup.files.set(ciPath, original);
  setup.files.set(stableRulesets[0], '{"enforcement":"disabled"}');
  rejects(setup, /not an unconditional command in a job required by both branches/);
});

test("selected test jobs are protected by an always-running failure-propagating summary", () => {
  const setup = fixture();
  const original = setup.files.get(ciPath);
  assert.deepEqual(checkDevelopmentRules(setup), []);
  for (const change of [
    (ci) =>
      ci.replace("needs.changes.outputs.web == 'true'", "needs.changes.outputs.web == 'false'"),
    (ci) => ci.replace("[changes, web, web-tests]", "[changes, web-tests]"),
    (ci) => ci.replace("[changes, web, web-tests]", "[changes, web]"),
    (ci) => ci.replace("if: always()", "if: success()"),
    (ci) => ci.replace("github.base_ref == 'dev'", "github.base_ref == 'main'"),
    (ci) => ci.replace('test "$RESULT" = skipped', "true"),
    (ci) => ci.replace('test "$RESULT" = success', 'test "$RESULT" != success'),
    (ci) => ci.replace("needs.web-tests.result", "needs.web.result"),
    (ci) => ci.replace("name: Web\n", "name: Optional Web\n"),
  ]) {
    setup.files.set(ciPath, change(original));
    rejects(setup, /not an unconditional command in a job required by both branches/);
  }
});

test("frontend evidence requires every shard and a blocking summary", () => {
  const setup = fixture();
  const path = "tests/example.test.ts";
  setup.files.set(path, setup.files.get(testPath));
  setup.rules["owner-only"].checks[0].path = path;
  setup.runners["node-ci"] = {
    job: "web-tests",
    step: "Frontend tests",
    kind: "vitest",
    command: "pnpm exec vitest run --shard=${{ matrix.shard }}",
  };
  assert.deepEqual(checkDevelopmentRules(setup), []);
  const original = setup.files.get(ciPath);
  for (const change of [
    (ci) => ci.replace('"1/2", "2/2"', '"1/2"'),
    (ci) => ci.replace('"2/2"', '"1/2"'),
    (ci) => ci.replace("shard: [", 'exclude: [{shard: "1/2"}]\n        shard: ['),
    (ci) => ci.replace('test "$SECONDARY" = success', "true"),
  ]) {
    setup.files.set(ciPath, change(original));
    rejects(setup, /not an unconditional command in a job required by both branches/);
  }
});

test("expands a composed package runner into its selected leaf commands", () => {
  const setup = fixture();
  const command = "pnpm verify:all";
  setup.files.set(
    ciPath,
    setup.files.get(ciPath).replace("node --test scripts/ci/development/*.test.mjs", command),
  );
  setup.runners["node-ci"] = {
    job: "web",
    step: "Test CI",
    kind: "node-test",
    command,
    expandsTo: "pnpm verify:ci && node --test scripts/ci/development/*.test.mjs",
  };
  setup.files.set(
    "package.json",
    JSON.stringify({
      scripts: {
        "verify:all": "pnpm verify:ci && node --test scripts/ci/development/*.test.mjs",
        "verify:ci": "node scripts/ci/development/run-node-tests.mjs scripts/ci scripts/qa",
      },
    }),
  );
  setup.discover = () => [testPath];
  assert.deepEqual(checkDevelopmentRules(setup), []);
});

test("rejects drift between a pnpm runner and its package script", () => {
  const setup = fixture();
  const runner = setup.runners["node-ci"];
  runner.command = "pnpm test:checks";
  runner.expandsTo = command;
  setup.files.set(ciPath, setup.files.get(ciPath).replace(command, runner.command));
  setup.files.set("package.json", '{"scripts":{"test:checks":"echo bypassed"}}');
  rejects(setup, /package script no longer runs the registered command/);
});

test("recursive evidence accepts discovered nested tests and rejects undiscovered paths", () => {
  const setup = fixture();
  const nested = "scripts/ci/development/nested/ownership.test.mjs";
  const recursive = `${recursiveNodeRunner} scripts/ci scripts/qa`;
  setup.files.set(ciPath, setup.files.get(ciPath).replace(command, recursive));
  setup.runners["node-ci"].command = recursive;
  setup.files.set(nested, setup.files.get(testPath));
  setup.rules["owner-only"].checks[0].path = nested;
  setup.discover = () => [nested];
  assert.deepEqual(checkDevelopmentRules(setup), []);
  setup.discover = () => [];
  rejects(setup, /not selected by required runner/);
  setup.discover = () => [nested];
  setup.files.set(nested, 'test.skip("rejects stale callers", () => { throw new Error(); });');
  rejects(setup, /no active test case/);
});

test("manual coverage must state why and specify observable acceptance", () => {
  const setup = fixture();
  const owner = setup.rules["owner-only"];
  delete owner.checks;
  owner.manual = { reason: "Only kernels installed on the real target can confirm this." };
  rejects(setup, /manual reason and acceptance criterion/);
  owner.manual.acceptance =
    "Verify only the owner can save in the packaged app on the target kernel.";
  assert.deepEqual(checkDevelopmentRules(setup), []);
});

test("the real repository gate runs, including required CI wiring", () => {
  const checker = fileURLToPath(new URL("./check-dev-rules.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [checker], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});
