import { collectSourceTexts, documentSections, languages } from "./development-rule-sources.mjs";
import { parseRuleDocument } from "./development-rule-markdown.mjs";

export function buildDevelopmentInventory(texts) {
  const documents = {};
  const rules = {};
  const failures = [];
  for (const path of Object.keys(texts).sort()) {
    const sections = documentSections(texts[path]);
    const parsed = parseRuleDocument(path, texts[path], sections);
    failures.push(...parsed.failures);
    documents[path] = { sections, references: parsed.references };
    const locale = languages.find((language) => path.startsWith(`docs/${language}/development/`));
    for (const definition of parsed.definitions) {
      const { id, line, heading, evidence, ...behavior } = definition;
      const rule = Object.hasOwn(rules, id) ? rules[id] : (rules[id] = { sources: {} });
      if (!locale) {
        failures.push(`${path}:${line}: define ${id} in a localized development document`);
        continue;
      }
      if (rule.sources[locale]) failures.push(`${path}:${line}: duplicate ${locale} rule ${id}`);
      rule.sources[locale] = { path, line, heading };
      if (locale === "en-us") {
        if (evidence) failures.push(`${path}:${line}: maintain checks in the English definition`);
        Object.assign(rule, behavior);
      } else {
        if (definition.checks || definition.manual)
          failures.push(`${path}:${line}: maintain check bindings once in the English definition`);
        rule.sources[locale].evidence = evidence;
      }
    }
  }
  const sortedRules = Object.fromEntries(
    Object.keys(rules)
      .sort()
      .map((id) => [id, rules[id]]),
  );
  return { inventory: { version: 1, rules: sortedRules, documents }, failures };
}

export function collectDevelopmentInventory(root) {
  return buildDevelopmentInventory(collectSourceTexts(root));
}
