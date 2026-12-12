import assert from "node:assert/strict";
import test from "node:test";
import { buildDevelopmentInventory } from "./development-rule-inventory.mjs";
import { checkDevelopmentRules } from "./check-dev-rules.mjs";

const en = "docs/en-us/development/example.md";
const zh = "docs/zh-cn/development/example.md";
const english =
  '# Example\n\n## Requirement\n\n<a id="rule-example-rule"></a>\n\n> !rule-id `example-rule`\n>\n> Only the owner may save.\n>\n> - !check [ci-tests](../../../scripts/ci/development/example.test.mjs)\n>   - !case `rejects stale owners`\n>\n> !manual-reason Native windows require observation.\n>\n> !manual-acceptance Verify focus in a real window.\n';
const chinese =
  '# 示例\n\n## 规则\n\n只有所有者可以保存。\n\n<a id="rule-example-rule"></a>\n\n> !rule-id `example-rule`\n>\n> !evidence [检查依据](../../en-us/development/example.md#rule-example-rule)\n';
const build = (text = english, translation = chinese) =>
  buildDevelopmentInventory({ [en]: text, [zh]: translation });

// This fixture's runner-free manual rule isolates source/translation/reference validation.
function manualInputs(parsed) {
  const { inventory } = parsed;
  delete inventory.rules["example-rule"].checks;
  const workflow = "on: {}\njobs: {}";
  const protections = '{"enforcement":"active","rules":[]}';
  const read = (path) => {
    if (path === "package.json") return "{}";
    if (path.endsWith(".yml")) return workflow;
    return protections;
  };
  return { inventory, runners: {}, read };
}

test("extracts marked Markdown rules, checks and manual evidence without a section ledger", () => {
  const { inventory, failures } = build();
  assert.deepEqual(failures, []);
  const rule = inventory.rules["example-rule"];
  assert.equal(rule.assertion, "Only the owner may save.");
  assert.deepEqual(rule.checks, [
    { runner: "ci-tests", path: "scripts/ci/development/example.test.mjs", cases: ["rejects stale owners"] },
  ]);
  assert.deepEqual(rule.manual, {
    reason: "Native windows require observation.",
    acceptance: "Verify focus in a real window.",
  });
  assert.equal(rule.sources["en-us"].heading, "Example › Requirement");
  assert.deepEqual(
    build(english.replaceAll("\n", "\r\n"), chinese.replaceAll("\n", "\r\n")),
    build(),
  );
  assert.deepEqual(checkDevelopmentRules(manualInputs(build())), []);
});

test("keeps stable rule links valid through heading changes and section moves", () => {
  const moved = english.replace(
    "## Requirement",
    "## Background\n\nExplanation.\n\n## Renamed requirement",
  );
  const parsed = build(moved);
  assert.deepEqual(parsed.failures, []);
  assert.equal(
    parsed.inventory.rules["example-rule"].sources["en-us"].heading,
    "Example › Renamed requirement",
  );
  assert.deepEqual(checkDevelopmentRules(manualInputs(parsed)), []);
  assert.equal(Object.keys(parsed.inventory.rules).length, 1);
  const constructor = build(
    english.replaceAll("example-rule", "constructor"),
    chinese.replaceAll("example-rule", "constructor"),
  );
  assert.deepEqual(constructor.failures, []);
  assert.equal(constructor.inventory.rules.constructor.assertion, "Only the owner may save.");
});

test("ignores fenced rule examples and indexes ordinary explanation sections automatically", () => {
  const examples =
    '\n\n## Explanation\n\n```markdown\n<a id="rule-example-rule"></a>\n\n> !rule-id `example-rule`\n>\n> !unknown example\n```\n';
  const parsed = build(english + examples + "\n\n>\n");
  assert.deepEqual(parsed.failures, []);
  assert.equal(parsed.inventory.documents[en].sections.length, 3);
  assert.deepEqual(checkDevelopmentRules(manualInputs(parsed)), []);
});

test("rejects duplicate definitions, missing anchors and malformed machine fields", () => {
  for (const [source, expected] of [
    [
      english + '\n\n<a id="rule-example-rule"></a>\n\n> !rule-id `example-rule`\n',
      /duplicate en-us rule/,
    ],
    [english.replace('<a id="rule-example-rule"></a>', ""), /stable .* anchor/],
    [english.replace("!rule-id `example-rule`", "!rule-id example-rule"), /valid inline-code/],
    [english.replace("!rule-id `example-rule`", "!规则 `example-rule`"), /!rule-id/],
    [english.replace("!check [ci-tests]", "!checks [ci-tests]"), /unknown or misplaced/],
    [
      english.replace("!case `rejects stale owners`", "!case rejects stale owners"),
      /inline-code test name/,
    ],
    [english.replace("../../../scripts/ci/development/example.test.mjs", "%GG"), /invalid rule definition/],
    [english + "\n\n!rule-id `outside`\n", /inside a rule blockquote/],
    [english + "\n\n- !rule-id `outside-list`\n", /inside a rule blockquote/],
    [english + '\n\n<a id="rule-orphan"></a>\n', /anchor requires its matching/],
    [
      english + "\n\n> !rule-id `missing-assertion`\n>\n> !manual-reason explanation\n",
      /stable .* anchor/,
    ],
    [english + "\n\n> !check [ci-tests](file.mjs)\n", /!rule-id/],
  ]) {
    assert.match(build(source).failures.join("\n"), expected);
  }
});

test("requires paired definitions, one English evidence binding and valid rule links", () => {
  const missing = build(english, "# 示例\n");
  assert.match(
    checkDevelopmentRules(manualInputs(missing)).join("\n"),
    /missing rule source in zh-cn/,
  );
  const linkSource = english + "\n\nSee [the rule][rule].\n\n[rule]: #rule-missing\n";
  const reference = build(linkSource);
  assert.match(
    checkDevelopmentRules(manualInputs(reference)).join("\n"),
    /unresolved rule reference/,
  );
  const wrong = build(english, chinese.replace("#rule-example-rule)", "#rule-unknown)"));
  assert.match(checkDevelopmentRules(manualInputs(wrong)).join("\n"), /unresolved rule reference/);
  assert.match(checkDevelopmentRules(manualInputs(wrong)).join("\n"), /Chinese !evidence/);
  const duplicate = build(
    english,
    chinese + ">\n> - !check [ci-tests](../../../scripts/ci/development/example.test.mjs)\n",
  );
  assert.match(duplicate.failures.join("\n"), /maintain check bindings once/);
  const empty = build(english.replace("Only the owner may save.", ""));
  assert.match(checkDevelopmentRules(manualInputs(empty)).join("\n"), /missing assertion/);
  const manual = manualInputs(build());
  delete manual.inventory.rules["example-rule"].manual.acceptance;
  assert.match(checkDevelopmentRules(manual).join("\n"), /manual reason and acceptance/);
});

test("builds a deterministic inventory independent of input enumeration order", () => {
  assert.deepEqual(buildDevelopmentInventory({ [zh]: chinese, [en]: english }), build());
});
