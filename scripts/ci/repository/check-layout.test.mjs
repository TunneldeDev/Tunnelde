import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  checkRepositoryLayout,
  layout,
  layoutFailures,
  localMarkdownLinkFailures,
} from "./check-layout.mjs";

function fixture() {
  const contents = Buffer.from("historical consumer\n");
  const contract = {
    scopes: {
      ".": {
        directories: ["docs", "scripts", "src", "tests", "src-tauri"],
        files: { "package.json": "Package-manager entry point." },
      },
      "scripts/ci": { directories: ["docs", "development"], files: {} },
      "docs/en-us/development": {
        directories: ["architecture"],
        files: { "README.md": "Stable navigation entry point." },
      },
    },
    immutableFixtures: {
      "tests/fixtures/plugin-compat/v1.json": createHash("sha256").update(contents).digest("hex"),
    },
    exceptions: { "src-tauri/vendor": "Pinned upstream layout." },
  };
  const paths = [
    "scripts/ci/docs/check-docs.mjs",
    "scripts/ci/docs/nested/check.test.mjs",
    "docs/en-us/development/README.md",
    "docs/en-us/development/architecture/overview.md",
    "src/features/editor/runtime/font.ts",
    "tests/features/editor/runtime/font.test.ts",
    "tests/fixtures/plugin-compat/v1.json",
    "src-tauri/vendor/upstream/lib.rs",
    "package.json",
  ];
  return { contract, paths, read: () => contents };
}

test("layout accepts responsibility groups, nested modules and justified entry points", () => {
  const { paths, contract, read } = fixture();
  assert.deepEqual(layoutFailures(paths, contract, read), []);
  contract.exceptions["src-tauri/vendor"] = "";
  assert.match(
    layoutFailures(paths, contract, read).join("\n"),
    /exception requires a justification/,
  );
});

test("layout rejects misplaced modules and ungrouped files", () => {
  const { paths, contract, read } = fixture();
  const failures = layoutFailures(
    [
      ...paths.filter((path) => path !== "scripts/ci/docs/check-docs.mjs"),
      "scripts/ci/check-docs.mjs",
      "scripts/ci/misc/check.mjs",
      "docs/en-us/development/other.md",
      "scratch.mjs",
    ],
    contract,
    read,
  ).join("\n");
  assert.match(failures, /misplaced responsibility/);
  assert.match(failures, /flat file requires/);
  assert.match(failures, /scratch\.mjs: flat file requires/);
});

test("layout checks source directories and preserves historical fixtures", () => {
  const { paths, contract, read } = fixture();
  const failures = layoutFailures(
    [...paths, "src/features/editor/font.ts", "tests/features/misc/stray.test.ts"],
    contract,
    () => Buffer.from("rewritten fixture"),
  ).join("\n");
  assert.match(failures, /test directory has no source owner/);
  assert.match(failures, /historical fixture bytes changed/);
  assert.match(
    layoutFailures(
      paths.filter((path) => !path.endsWith("v1.json")),
      contract,
      read,
    ).join("\n"),
    /missing historical fixture/,
  );
});

test("the real repository layout contract and its exception justifications pass", () => {
  assert.deepEqual(checkRepositoryLayout(), []);
  assert.ok(Object.keys(layout.exceptions).length > 0);
  assert.ok(layout.exceptions[".vscode"].trim());
  const conventionalAndNested = [
    ".vscode/extensions.json",
    ".vscode/settings.json",
    "scripts/ci/docs/new-responsibility/check.mjs",
    "src/features/editor/new-responsibility/module.ts",
    "tests/features/editor/new-responsibility/module.test.ts",
  ];
  assert.deepEqual(
    layoutFailures(conventionalAndNested, {
      ...layout,
      immutableFixtures: {},
    }),
    [],
  );
});

test("local documentation links follow moved owners while fenced examples and external links remain valid", () => {
  const paths = [
    "docs/en-us/development/README.md",
    "docs/en-us/development/architecture/overview.md",
  ];
  const texts = new Map([
    [
      paths[0],
      "[Architecture](architecture/overview.md)\n\n```md\n[Example](missing.md)\n```\n\n[External](https://example.org/)\n",
    ],
    [paths[1], "[Development](../README.md)\n"],
  ]);
  const read = (path) => texts.get(path);
  assert.deepEqual(localMarkdownLinkFailures(paths, read), []);
  texts.set(paths[0], "[Architecture][owner]\n\n[owner]: architecture.md\n");
  assert.match(
    localMarkdownLinkFailures(paths, read).join("\n"),
    /missing local link architecture\.md/,
  );
});
