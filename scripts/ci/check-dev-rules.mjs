import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkDevelopmentEntrypoints,
  collectSources,
  languages,
} from "./development-rule-sources.mjs";
import { createEvidenceValidator } from "./development-rule-evidence.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const contract = "scripts/contracts/development";
const readText = (path) => readFileSync(join(root, path), "utf8");
const nonempty = (value) => typeof value === "string" && Boolean(value.trim());
const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
const entries = (value) => Object.entries(isObject(value) ? value : {});

export function checkDevelopmentRules({ sources, inventory, rules, runners, read }) {
  const failures = [];
  const fail = (message) => failures.push(message);
  const sightings = new Map();
  const verifyEvidence = createEvidenceValidator(read, runners, fail);

  for (const [id, rule] of entries(rules)) {
    if (
      !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) ||
      !isObject(rule) ||
      !nonempty(rule.assertion)
    ) {
      fail(`${id}: invalid rule ID or missing assertion`);
      continue;
    }
    const hasChecks = Array.isArray(rule.checks) && rule.checks.length > 0;
    const hasManual =
      isObject(rule.manual) && nonempty(rule.manual.reason) && nonempty(rule.manual.acceptance);
    if (
      (!hasChecks && !hasManual) ||
      ("manual" in rule && !hasManual) ||
      ("checks" in rule && !hasChecks)
    ) {
      fail(
        `${id}: use executable checks, a specific manual reason and acceptance criterion, or both`,
      );
    }
    if (hasChecks) {
      for (const item of rule.checks) {
        if (!isObject(item)) fail(`${id}: malformed check reference`);
        else verifyEvidence(item, id);
      }
    }
  }

  for (const [path, sections] of Object.entries(sources)) {
    const recorded = new Map(entries(inventory[path]));
    for (const { heading, digest, line } of sections) {
      const label = `${path}:${line} (${heading})`;
      const entry = recorded.get(heading);
      recorded.delete(heading);
      if (!isObject(entry)) {
        fail(`${label}: unclassified development section`);
        continue;
      }
      if (entry.digest !== digest)
        fail(`${label}: source changed; review the rule and enforcing evidence`);
      if (nonempty(entry.info) && !Object.hasOwn(entry, "rules")) continue;
      if (
        Object.hasOwn(entry, "info") ||
        !Array.isArray(entry.rules) ||
        !entry.rules.length ||
        new Set(entry.rules).size !== entry.rules.length
      ) {
        fail(`${label}: identify the rules or explain why this section is informational`);
        continue;
      }
      for (const id of entry.rules) {
        if (!Object.hasOwn(rules, id)) fail(`${label}: unknown rule ${id}`);
        if (!sightings.has(id)) sightings.set(id, new Set());
        sightings.get(id).add(path);
      }
    }
    for (const heading of recorded.keys()) fail(`${path}: obsolete section (${heading})`);
  }
  for (const [path] of entries(inventory)) {
    if (!Object.hasOwn(sources, path)) fail(`${path}: obsolete source document`);
  }
  const ruleIds = (path) =>
    new Set(
      entries(inventory[path]).flatMap(([, item]) =>
        Array.isArray(item?.rules) ? item.rules : [],
      ),
    );
  for (const path of Object.keys(sources)) {
    if (!path.startsWith("docs/en-us/development/")) continue;
    const translation = path.replace("docs/en-us/", "docs/zh-cn/");
    if (!Object.hasOwn(sources, translation)) {
      fail(`${path}: missing translated source ${translation}`);
      continue;
    }
    const en = ruleIds(path);
    const zh = ruleIds(translation);
    for (const id of en) if (!zh.has(id)) fail(`${translation}: missing paired rule ${id}`);
    for (const id of zh) if (!en.has(id)) fail(`${path}: missing paired rule ${id}`);
  }
  for (const [id] of entries(rules)) {
    const paths = [...(sightings.get(id) ?? [])];
    const missing = languages.filter(
      (locale) => !paths.some((path) => path.startsWith(`docs/${locale}/development/`)),
    );
    if (missing.length) fail(`${id}: missing rule source in ${missing.join(", ")}`);
  }
  return failures;
}

function main() {
  const sources = collectSources(root);
  if (process.argv[2] === "--sections") {
    const filter = process.argv.slice(3);
    console.log(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(sources).filter(([path]) => !filter.length || filter.includes(path)),
        ),
        null,
        2,
      ),
    );
    return;
  }
  const readRecord = (name) => JSON.parse(readText(`${contract}/${name}.json`));
  const rules = readRecord("rules");
  const inventory = readRecord("sections.gen");
  const inputs = { sources, inventory, read: readText };
  const failures = [
    ...checkDevelopmentEntrypoints(inputs),
    ...checkDevelopmentRules({ ...inputs, rules, runners: readRecord("runners") }),
  ];
  for (const failure of failures) console.error(`[dev-rules] ${failure}`);
  if (failures.length) process.exitCode = 1;
  else
    console.log(
      `[dev-rules] ${Object.keys(rules).length} rules in ${Object.keys(sources).length} development documents checked`,
    );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
