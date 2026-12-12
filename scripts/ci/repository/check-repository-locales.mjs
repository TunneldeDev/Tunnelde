#!/usr/bin/env node

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const issueTemplateDirectory = ".github/ISSUE_TEMPLATE";
const chineseSuffix = ".zh-cn.yml";
const chineseText = /\p{Script=Han}/u;
const latinText = /[A-Za-z]/;
const issueFormTypes = new Set(["markdown", "textarea", "input", "dropdown", "checkboxes"]);
const staleMessages = [
  "stale-issue-message",
  "stale-pr-message",
  "close-issue-message",
  "close-pr-message",
];

const stableStringify = (value) => JSON.stringify(value ?? null);

function validateIssueForm(form, path, fail) {
  if (!form || typeof form !== "object" || Array.isArray(form)) {
    fail(`${path}: issue form must be an object`);
    return false;
  }
  if (typeof form.name !== "string" || !form.name.trim()) fail(`${path}: missing template name`);
  if (typeof form.description !== "string" || !form.description.trim())
    fail(`${path}: missing template description`);
  if (!Array.isArray(form.body) || !form.body.length) {
    fail(`${path}: issue form body must be a non-empty array`);
    return false;
  }

  const ids = new Set();
  for (const [index, item] of form.body.entries()) {
    const label = `${path}: body[${index}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      fail(`${label}: body item must be an object`);
      continue;
    }
    if (!issueFormTypes.has(item.type)) fail(`${label}: unsupported type ${String(item.type)}`);
    if (!item.attributes || typeof item.attributes !== "object" || Array.isArray(item.attributes))
      fail(`${label}: missing attributes object`);
    if (item.type !== "markdown") {
      if (typeof item.id !== "string" || !item.id.trim()) fail(`${label}: missing id`);
      else if (ids.has(item.id)) fail(`${label}: duplicate id ${item.id}`);
      else ids.add(item.id);
    }
    if (item.attributes?.options !== undefined && !Array.isArray(item.attributes.options))
      fail(`${label}: options must be an array`);
  }
  return true;
}

function requireChinese(value, label, fail) {
  if (typeof value !== "string" || !value.trim()) {
    fail(`${label}: missing text`);
    return;
  }
  if (!chineseText.test(value)) fail(`${label}: missing Simplified Chinese text`);
}

function requireBilingual(value, label, fail) {
  if (typeof value !== "string" || !value.trim()) {
    fail(`${label}: missing text`);
    return;
  }
  if (!chineseText.test(value) || !latinText.test(value))
    fail(`${label}: expected English and Simplified Chinese text`);
}

function compareIssueForms(english, chinese, englishPath, chinesePath, fail) {
  for (const key of ["title", "labels", "assignees", "projects", "type"]) {
    if (stableStringify(english[key]) !== stableStringify(chinese[key]))
      fail(`${chinesePath}: ${key} must match ${englishPath}`);
  }
  if (!Array.isArray(english.body) || !Array.isArray(chinese.body)) return;
  if (english.body.length !== chinese.body.length) {
    fail(`${chinesePath}: body length must match ${englishPath}`);
    return;
  }
  for (const [index, englishItem] of english.body.entries()) {
    const chineseItem = chinese.body[index];
    const label = `${chinesePath}: body[${index}]`;
    for (const key of ["type", "id"]) {
      if (stableStringify(englishItem[key]) !== stableStringify(chineseItem[key]))
        fail(`${label}: ${key} must match ${englishPath}`);
    }
    if (stableStringify(englishItem.validations) !== stableStringify(chineseItem.validations))
      fail(`${label}: validations must match ${englishPath}`);
    for (const key of ["render", "multiple"]) {
      if (
        stableStringify(englishItem.attributes?.[key]) !==
        stableStringify(chineseItem.attributes?.[key])
      )
        fail(`${label}: attributes.${key} must match ${englishPath}`);
    }
    const englishOptions = englishItem.attributes?.options;
    const chineseOptions = chineseItem.attributes?.options;
    if (Array.isArray(englishOptions) || Array.isArray(chineseOptions)) {
      if (!Array.isArray(englishOptions) || !Array.isArray(chineseOptions)) {
        fail(`${label}: options must exist in both templates`);
        continue;
      }
      if (englishOptions.length !== chineseOptions.length)
        fail(`${label}: option count must match ${englishPath}`);
      for (let optionIndex = 0; optionIndex < englishOptions.length; optionIndex += 1) {
        const englishRequired = englishOptions[optionIndex]?.required;
        const chineseRequired = chineseOptions[optionIndex]?.required;
        if (stableStringify(englishRequired) !== stableStringify(chineseRequired))
          fail(`${label}: option ${optionIndex} required flag must match ${englishPath}`);
      }
    }
  }
}

function validateChineseForm(form, path, fail) {
  requireChinese(form.name, `${path}: name`, fail);
  requireChinese(form.description, `${path}: description`, fail);
  for (const [index, item] of form.body.entries()) {
    const attributes = item.attributes ?? {};
    const label = `${path}: body[${index}]`;
    if (item.type !== "markdown") requireChinese(attributes.label, `${label}.label`, fail);
    if (attributes.description !== undefined)
      requireChinese(attributes.description, `${label}.description`, fail);
    if (item.type === "markdown") requireChinese(attributes.value, `${label}.value`, fail);
    if (item.type === "textarea" && attributes.placeholder !== undefined)
      requireChinese(attributes.placeholder, `${label}.placeholder`, fail);
    if (item.type === "checkboxes") {
      for (const [optionIndex, option] of (attributes.options ?? []).entries())
        requireChinese(option?.label, `${label}.options[${optionIndex}].label`, fail);
    }
    if (
      item.type === "dropdown" &&
      Array.isArray(attributes.options) &&
      !attributes.options.some((option) => chineseText.test(String(option)))
    )
      fail(`${label}.options: expected at least one Simplified Chinese option`);
  }
}

export function checkRepositoryLocales({ read, issueTemplateFiles }) {
  const failures = [];
  const fail = (message) => failures.push(message);
  const readText = (path) => {
    try {
      return read(path);
    } catch {
      fail(`${path}: missing`);
      return null;
    }
  };
  const parse = (path) => {
    const text = readText(path);
    if (text === null) return null;
    try {
      return load(text);
    } catch (error) {
      fail(`${path}: invalid YAML (${error.message})`);
      return null;
    }
  };

  const files = new Set(issueTemplateFiles);
  const englishForms = [...files]
    .filter(
      (name) => name.endsWith(".yml") && name !== "config.yml" && !name.endsWith(chineseSuffix),
    )
    .sort();
  const chineseForms = new Set([...files].filter((name) => name.endsWith(chineseSuffix)));

  for (const englishName of englishForms) {
    const chineseName = englishName.replace(/\.yml$/, chineseSuffix);
    const englishPath = `${issueTemplateDirectory}/${englishName}`;
    const chinesePath = `${issueTemplateDirectory}/${chineseName}`;
    if (!files.has(chineseName)) {
      fail(`${chinesePath}: missing Simplified Chinese issue form`);
      continue;
    }
    chineseForms.delete(chineseName);
    const english = parse(englishPath);
    const chinese = parse(chinesePath);
    if (!english || !chinese) continue;
    if (!validateIssueForm(english, englishPath, fail)) continue;
    if (!validateIssueForm(chinese, chinesePath, fail)) continue;
    compareIssueForms(english, chinese, englishPath, chinesePath, fail);
    validateChineseForm(chinese, chinesePath, fail);
  }
  for (const orphan of chineseForms)
    fail(`${issueTemplateDirectory}/${orphan}: missing English issue form`);

  const configPath = `${issueTemplateDirectory}/config.yml`;
  const config = parse(configPath);
  if (config) {
    if (config.blank_issues_enabled !== false)
      fail(`${configPath}: blank issues must remain disabled`);
    if (!Array.isArray(config.contact_links) || !config.contact_links.length)
      fail(`${configPath}: contact_links must be a non-empty array`);
    else {
      for (const [index, link] of config.contact_links.entries()) {
        requireBilingual(link?.name, `${configPath}: contact_links[${index}].name`, fail);
        requireBilingual(link?.about, `${configPath}: contact_links[${index}].about`, fail);
        if (typeof link?.url !== "string" || !link.url.startsWith("https://"))
          fail(`${configPath}: contact_links[${index}].url must use HTTPS`);
      }
    }
  }

  const pullRequestPath = ".github/pull_request_template.md";
  const pullRequest = readText(pullRequestPath);
  if (pullRequest !== null) {
    requireBilingual(pullRequest, pullRequestPath, fail);
    if (!pullRequest.includes("Conventional Commits"))
      fail(`${pullRequestPath}: missing Conventional Commits guidance`);
  }

  const stalePath = ".github/workflows/stale.yml";
  const stale = parse(stalePath);
  const staleStep = stale?.jobs?.stale?.steps?.find((step) =>
    String(step?.uses ?? "").startsWith("actions/stale@"),
  );
  if (!staleStep) fail(`${stalePath}: missing actions/stale step`);
  else {
    for (const key of staleMessages)
      requireBilingual(staleStep.with?.[key], `${stalePath}: ${key}`, fail);
  }

  for (const { english, chinese, title, englishLink, chineseLink } of [
    {
      english: "CONTRIBUTING.md",
      chinese: "CONTRIBUTING.zh-cn.md",
      title: "# 贡献指南",
      englishLink: "CONTRIBUTING.zh-cn.md",
      chineseLink: "CONTRIBUTING.md",
    },
    {
      english: "SECURITY.md",
      chinese: "SECURITY.zh-cn.md",
      title: "# 安全政策",
      englishLink: "SECURITY.zh-cn.md",
      chineseLink: "SECURITY.md",
    },
  ]) {
    const englishText = readText(english);
    const chineseTextValue = readText(chinese);
    if (englishText !== null && !englishText.includes(englishLink))
      fail(`${english}: missing link to ${englishLink}`);
    if (chineseTextValue !== null) {
      requireChinese(chineseTextValue, chinese, fail);
      if (!chineseTextValue.includes(title)) fail(`${chinese}: missing ${title}`);
      if (!chineseTextValue.includes(chineseLink))
        fail(`${chinese}: missing link to ${chineseLink}`);
    }
  }

  const chineseContributing = readText("CONTRIBUTING.zh-cn.md");
  if (
    chineseContributing !== null &&
    !chineseContributing.includes("docs/zh-cn/development/working-agreements.md")
  )
    fail("CONTRIBUTING.zh-cn.md: missing link to Chinese development conventions");
  const chineseSecurity = readText("SECURITY.zh-cn.md");
  if (
    chineseSecurity !== null &&
    !chineseSecurity.includes("https://github.com/TunneldeDev/Tunnelde/security/advisories/new")
  )
    fail("SECURITY.zh-cn.md: missing security advisory URL");

  for (const path of ["README.md", "README.en-us.md", "README.zh-cn.md"]) {
    const text = readText(path);
    if (text !== null && !text.includes("CONTRIBUTING.zh-cn.md"))
      fail(`${path}: missing link to CONTRIBUTING.zh-cn.md`);
  }

  return failures;
}

function main() {
  const issueTemplateFiles = readdirSync(join(root, issueTemplateDirectory), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  const failures = checkRepositoryLocales({
    issueTemplateFiles,
    read: (path) => readFileSync(join(root, path), "utf8"),
  });
  for (const failure of failures) console.error(`[repository-locales] ${failure}`);
  if (failures.length) process.exitCode = 1;
  else
    console.log(
      `[repository-locales] bilingual issue forms, contact links, PR guidance, policies and stale messages checked`,
    );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
