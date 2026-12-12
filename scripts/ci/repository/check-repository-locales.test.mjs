import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkRepositoryLocales } from "./check-repository-locales.mjs";

const issueDirectory = ".github/ISSUE_TEMPLATE";
const bugEnglish = `${issueDirectory}/bug_report.yml`;
const bugChinese = `${issueDirectory}/bug_report.zh-cn.yml`;
const featureEnglish = `${issueDirectory}/feature_request.yml`;
const featureChinese = `${issueDirectory}/feature_request.zh-cn.yml`;

function fixture() {
  return new Map([
    [
      bugEnglish,
      `name: Bug report (English)
description: Report a problem
title: "[bug] "
labels: ["bug"]
body:
  - type: markdown
    attributes:
      value: |
        Remove private data.
  - type: textarea
    id: actual
    attributes:
      label: What happened
      description: Expected and actual behavior.
    validations:
      required: true
  - type: dropdown
    id: os
    attributes:
      label: Operating system
      options:
        - Windows 11
        - Other
    validations:
      required: true
`,
    ],
    [
      bugChinese,
      `name: 错误报告（简体中文）
description: 报告问题
title: "[bug] "
labels: ["bug"]
body:
  - type: markdown
    attributes:
      value: |
        请移除隐私数据。
  - type: textarea
    id: actual
    attributes:
      label: 发生了什么
      description: 预期与实际行为。
    validations:
      required: true
  - type: dropdown
    id: os
    attributes:
      label: 操作系统
      options:
        - Windows 11
        - 其他
    validations:
      required: true
`,
    ],
    [
      featureEnglish,
      `name: Feature request (English)
description: Suggest an improvement
title: "[feature] "
labels: ["enhancement"]
body:
  - type: textarea
    id: problem
    attributes:
      label: Problem
    validations:
      required: true
  - type: checkboxes
    id: checks
    attributes:
      label: Before submitting
      options:
        - label: I searched existing issues.
          required: true
`,
    ],
    [
      featureChinese,
      `name: 功能请求（简体中文）
description: 建议改进
title: "[feature] "
labels: ["enhancement"]
body:
  - type: textarea
    id: problem
    attributes:
      label: 问题
    validations:
      required: true
  - type: checkboxes
    id: checks
    attributes:
      label: 提交前
      options:
        - label: 我已搜索现有 issue。
          required: true
`,
    ],
    [
      `${issueDirectory}/config.yml`,
      `blank_issues_enabled: false
contact_links:
  - name: Security report / 安全漏洞报告
    url: https://github.com/TunneldeDev/Tunnelde/security/advisories/new
    about: Report privately. / 私下报告。
  - name: Questions and ideas / 问题与想法
    url: https://github.com/TunneldeDev/Tunnelde/discussions
    about: Ask for help. / 寻求帮助。
`,
    ],
    [
      ".github/pull_request_template.md",
      "<!-- English: Follow Conventional Commits. -->\n<!-- 中文：遵循 Conventional Commits。 -->\n",
    ],
    [
      ".github/workflows/stale.yml",
      `jobs:
  stale:
    steps:
      - uses: actions/stale@v9
        with:
          stale-issue-message: English / 中文
          stale-pr-message: English / 中文
          close-issue-message: English / 中文
          close-pr-message: English / 中文
`,
    ],
    ["CONTRIBUTING.md", "[简体中文](CONTRIBUTING.zh-cn.md)\n"],
    [
      "CONTRIBUTING.zh-cn.md",
      "# 贡献指南\n\n[English](CONTRIBUTING.md)\n\n[开发规范](docs/zh-cn/development/working-agreements.md)\n",
    ],
    ["SECURITY.md", "[简体中文](SECURITY.zh-cn.md)\n"],
    [
      "SECURITY.zh-cn.md",
      "# 安全政策\n\n[English](SECURITY.md)\n\n<https://github.com/TunneldeDev/Tunnelde/security/advisories/new>\n",
    ],
    ["README.md", "[贡献指南](CONTRIBUTING.zh-cn.md)\n"],
    ["README.en-us.md", "[贡献指南](CONTRIBUTING.zh-cn.md)\n"],
    ["README.zh-cn.md", "[贡献指南](CONTRIBUTING.zh-cn.md)\n"],
  ]);
}

function check(files) {
  return checkRepositoryLocales({
    issueTemplateFiles: [...files.keys()]
      .filter((path) => path.startsWith(`${issueDirectory}/`))
      .map((path) => path.slice(issueDirectory.length + 1)),
    read: (path) => {
      if (!files.has(path)) throw new Error("missing fixture");
      return files.get(path);
    },
  });
}

test("accepts structurally equivalent English and Simplified Chinese entry points", () => {
  assert.deepEqual(check(fixture()), []);
});

test("rejects missing and orphaned Chinese issue forms", () => {
  const missing = fixture();
  missing.delete(bugChinese);
  assert.match(check(missing).join("\n"), /bug_report\.zh-cn\.yml: missing/);

  const orphan = fixture();
  orphan.set(`${issueDirectory}/question.zh-cn.yml`, "name: 问题\n");
  assert.match(check(orphan).join("\n"), /question\.zh-cn\.yml: missing English issue form/);
});

test("rejects structural drift, required-field changes and dropdown choice drift", () => {
  const files = fixture();
  files.set(
    bugChinese,
    files
      .get(bugChinese)
      .replace("required: true", "required: false")
      .replace("        - 其他", "        - 其他\n        - 新增选项"),
  );
  const failures = check(files).join("\n");
  assert.match(failures, /validations must match/);
  assert.match(failures, /option count must match/);
});

test("rejects English-only text in localized issue forms", () => {
  const files = fixture();
  files.set(bugChinese, files.get(bugChinese).replace("label: 发生了什么", "label: What happened"));
  assert.match(check(files).join("\n"), /body\[1\]\.label: missing Simplified Chinese text/);
});

test("requires bilingual contact links, PR guidance, stale messages and root policies", () => {
  const files = fixture();
  files.set(
    `${issueDirectory}/config.yml`,
    files
      .get(`${issueDirectory}/config.yml`)
      .replace("Report privately. / 私下报告。", "Report privately."),
  );
  files.set(".github/pull_request_template.md", "<!-- English: Follow Conventional Commits. -->\n");
  files.set(
    ".github/workflows/stale.yml",
    files.get(".github/workflows/stale.yml").replace("English / 中文", "English only"),
  );
  files.delete("SECURITY.zh-cn.md");
  const failures = check(files).join("\n");
  assert.match(failures, /contact_links\[0\]\.about: expected English and Simplified Chinese/);
  assert.match(failures, /pull_request_template\.md: expected English and Simplified Chinese/);
  assert.match(failures, /stale-issue-message: expected English and Simplified Chinese/);
  assert.match(failures, /SECURITY\.zh-cn\.md: missing/);
});

test("the real repository gate passes", () => {
  const checker = fileURLToPath(new URL("./check-repository-locales.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [checker], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});
