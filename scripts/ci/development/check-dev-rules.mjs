import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDevelopmentEntrypoints, languages } from "./development-rule-sources.mjs";
import { collectDevelopmentInventory } from "./development-rule-inventory.mjs";
import { createEvidenceValidator } from "./development-rule-evidence.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const nonempty = (value) => typeof value === "string" && Boolean(value.trim());
const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);

export function checkDevelopmentRules({ inventory, runners, read, discover }) {
  const failures = [];
  const fail = (message) => failures.push(message);
  const verifyEvidence = createEvidenceValidator(read, runners, fail, discover);
  const { rules, documents } = inventory;

  for (const [id, rule] of Object.entries(rules)) {
    const source = rule.sources["en-us"] ?? rule.sources["zh-cn"];
    const label = source ? `${source.path}:${source.line} (${id})` : id;
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) || !nonempty(rule.assertion))
      fail(`${label}: invalid rule ID or missing assertion in the English definition`);
    const hasChecks = Array.isArray(rule.checks) && rule.checks.length > 0;
    const hasManual =
      isObject(rule.manual) && nonempty(rule.manual.reason) && nonempty(rule.manual.acceptance);
    if (
      (!hasChecks && !hasManual) ||
      ("manual" in rule && !hasManual) ||
      ("checks" in rule && !hasChecks)
    )
      fail(
        `${label}: use executable checks, a specific manual reason and acceptance criterion, or both`,
      );
    if (hasChecks) {
      for (const item of rule.checks) {
        if (!isObject(item)) fail(`${label}: malformed check reference`);
        else {
          if (item.cases && new Set(item.cases).size !== item.cases.length)
            fail(`${label}: duplicate named test case`);
          verifyEvidence(item, label);
        }
      }
    }
    for (const locale of languages) {
      if (!rule.sources[locale]) fail(`${label}: missing rule source in ${locale}`);
    }
    const english = rule.sources["en-us"];
    const chinese = rule.sources["zh-cn"];
    if (english && chinese) {
      if (english.path.replace("/en-us/", "/zh-cn/") !== chinese.path)
        fail(`${label}: define corresponding rules in paired language documents`);
      if (chinese.evidence?.path !== english.path || chinese.evidence.anchor !== `rule-${id}`)
        fail(`${label}: Chinese !evidence must link to the English definition`);
    }
  }

  for (const [path, document] of Object.entries(documents)) {
    if (path.startsWith("docs/")) {
      const paired = path.startsWith("docs/en-us/")
        ? path.replace("/en-us/", "/zh-cn/")
        : path.replace("/zh-cn/", "/en-us/");
      if (!documents[paired]) fail(`${path}: missing translated source ${paired}`);
    }
    for (const reference of document.references) {
      const id = reference.anchor.slice("rule-".length);
      const definition = Object.values(rules[id]?.sources ?? {}).find(
        (source) => source.path === reference.path,
      );
      if (!definition)
        fail(
          `${path}:${reference.line}: unresolved rule reference ${reference.path}#${reference.anchor}`,
        );
    }
  }
  return failures;
}

function main() {
  const { inventory, failures } = collectDevelopmentInventory(root);
  const read = (path) => readFileSync(join(root, path), "utf8");
  if (process.argv[2] === "--sections") {
    const paths = process.argv.slice(3);
    console.log(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(inventory.documents).filter(
            ([path]) => !paths.length || paths.includes(path),
          ),
        ),
        null,
        2,
      ),
    );
    return;
  }
  const runners = JSON.parse(read("scripts/contracts/development/runners.json"));
  failures.push(
    ...checkDevelopmentEntrypoints({ inventory, read }),
    ...checkDevelopmentRules({ inventory, runners, read }),
  );
  for (const failure of failures) console.error(`[dev-rules] ${failure}`);
  if (failures.length) process.exitCode = 1;
  else
    console.log(
      `[dev-rules] ${Object.keys(inventory.rules).length} rules in ${Object.keys(inventory.documents).length} development documents checked`,
    );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
