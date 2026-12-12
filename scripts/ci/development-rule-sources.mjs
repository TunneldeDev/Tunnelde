import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fromMarkdown } from "mdast-util-from-markdown";

export const languages = ["en-us", "zh-cn"];

function* markdownPaths(root, directory) {
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) yield* markdownPaths(root, path);
    else if (entry.isFile() && path.endsWith(".md")) yield path;
  }
}

export function documentSections(text) {
  const source = text.replace(/\r\n/g, "\n");
  const headings = fromMarkdown(source).children.filter((node) => node.type === "heading");
  const starts = [];
  const occurrences = new Map();
  const parents = [];
  if (!headings.length || source.slice(0, headings[0].position.start.offset).trim()) {
    starts.push({ heading: "(preamble)", offset: 0, line: 1 });
  }
  for (const { depth, position } of headings) {
    const offset = position.start.offset;
    // Keep the source spelling, including inline links/code, without the heading syntax.
    const title = source
      .slice(offset, position.end.offset)
      .replace(/^#{1,6}[ \t]+/, "")
      .replace(/\n[=-]+[ \t]*$/, "")
      .replace(/[ \t]+#+[ \t]*$/, "")
      .replace(/\s+/g, " ")
      .trim();
    while (parents.length && parents.at(-1).depth >= depth) parents.pop();
    const heading = [...parents.map((parent) => parent.title), title].join(" › ");
    const occurrence = (occurrences.get(heading) ?? 0) + 1;
    occurrences.set(heading, occurrence);
    const key = occurrence > 1 ? `${heading} [${occurrence}]` : heading;
    parents.push({ title: occurrence > 1 ? `${title} [${occurrence}]` : title, depth });
    starts.push({ heading: key, offset, line: position.start.line });
  }
  return starts.map(({ heading, offset, line }, index) => ({
    heading,
    line,
    digest: createHash("sha256")
      .update(source.slice(offset, starts[index + 1]?.offset).trimEnd())
      .digest("hex"),
  }));
}

export function collectSourceTexts(root) {
  const paths = [
    "CONTRIBUTING.md",
    ...languages.flatMap((language) => [...markdownPaths(root, `docs/${language}/development`)]),
  ].sort();
  return Object.fromEntries(paths.map((path) => [path, readFileSync(join(root, path), "utf8")]));
}

function containsLink(node, url) {
  return node.type === "link"
    ? node.url === url
    : Boolean(node.children?.some((child) => containsLink(child, url)));
}

export function checkDevelopmentEntrypoints({ inventory, read }) {
  const failures = [];
  const policyLinks = new Map();
  for (const language of languages) {
    const directory = `docs/${language}/development`;
    const policy = `${directory}/working-agreements.md`;
    const [title, first] = inventory.documents[policy]?.sections ?? [];
    const definition = inventory.rules["development-rule-enforcement"]?.sources[language];
    if (!title || !first || definition?.path !== policy || definition.heading !== first.heading) {
      failures.push(
        `${policy}: development enforcement must be in the first section after the title`,
      );
      continue;
    }
    const heading = first.heading.slice(title.heading.length + " › ".length);
    const anchor = heading
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_ -]/gu, "")
      .replaceAll(" ", "-");
    const index = `${directory}/README.md`;
    const opener = fromMarkdown(read(index)).children.find((node) => node.type === "paragraph");
    if (!opener || !containsLink(opener, `working-agreements.md#${anchor}`)) {
      failures.push(`${index}: link the primary rule in the first paragraph`);
    }
    policyLinks.set(language, `${policy}#${anchor}`);
  }
  for (const [path, locales] of [
    ["AGENTS.md", ["en-us"]],
    ["CONTRIBUTING.md", languages],
  ]) {
    const opener = fromMarkdown(read(path)).children.find((node) => node.type === "paragraph");
    if (!opener || !locales.every((locale) => containsLink(opener, policyLinks.get(locale)))) {
      failures.push(`${path}: link the primary rule in the first paragraph`);
    }
  }
  return failures;
}
