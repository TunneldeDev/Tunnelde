import { posix } from "node:path";
import { fromMarkdown } from "mdast-util-from-markdown";

const ruleId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const marker = /^!([a-z][a-z-]*)(?:\s|$)/;
const text = (node) => node?.value ?? node?.children?.map(text).join("") ?? "";

function localTarget(path, url) {
  const [file, ...fragments] = url.split("#");
  const anchor = fragments.join("#");
  if (/^[a-z]+:|^\/\//i.test(file)) return null;
  return {
    path: file ? posix.normalize(posix.join(posix.dirname(path), decodeURI(file))) : path,
    anchor: anchor ? decodeURIComponent(anchor) : "",
  };
}

function fieldValue(node, field, type) {
  const children = node?.children ?? [];
  if (
    children.length !== 2 ||
    children[0].type !== "text" ||
    children[0].value.trim() !== `!${field}` ||
    children[1].type !== type
  )
    return null;
  return children[1];
}

export function parseRuleDocument(path, source, sections) {
  const nodes = fromMarkdown(source.replace(/\r\n/g, "\n")).children;
  const linkDefinitions = new Map(
    nodes.filter((node) => node.type === "definition").map((node) => [node.identifier, node.url]),
  );
  const definitions = [];
  const references = [];
  const failures = [];
  const anchorText = (node) =>
    node &&
    (node.type === "html" ||
      (node.type === "paragraph" && node.children.every((child) => child.type === "html")))
      ? text(node).trim()
      : "";
  const anchors = nodes.map(anchorText);
  const fail = (node, message) => failures.push(`${path}:${node.position.start.line}: ${message}`);

  function parseDefinition(node, previous) {
    const [header, ...body] = node.children;
    const id = fieldValue(header, "rule-id", "inlineCode")?.value;
    if (!id || !ruleId.test(id)) {
      fail(header, "use !rule-id followed by one valid inline-code rule ID");
      return;
    }
    const anchor = `<a id="rule-${id}"></a>`;
    if (anchorText(previous) !== anchor || anchors.filter((value) => value === anchor).length !== 1)
      fail(header, `${id}: precede the definition with one stable ${anchor} anchor`);
    const line = node.position.start.line;
    const section = sections.findLast((item) => item.line <= line);
    const definition = { id, line, heading: section?.heading ?? "(preamble)" };
    const assertions = [];

    function field(node, children = []) {
      const value = text(node);
      const name = marker.exec(value)?.[1];
      if (name === "check") {
        const link = fieldValue(node, name, "link");
        const target = link && localTarget(path, link.url);
        if (!target || target.anchor || !ruleId.test(text(link))) {
          fail(node, `${id}: !check requires a runner link to a repository file`);
          return;
        }
        const check = { runner: text(link), path: target.path };
        const cases = [];
        for (const list of children) {
          if (list.type !== "list") {
            fail(list, `${id}: !check children must be !case list items`);
            continue;
          }
          for (const item of list.children) {
            const entry = item.children[0];
            const test = fieldValue(entry, "case", "inlineCode")?.value;
            if (item.children.length !== 1 || !test?.trim())
              fail(item, `${id}: !case requires one nonempty inline-code test name`);
            else cases.push(test);
          }
        }
        if (cases.length) check.cases = cases;
        (definition.checks ??= []).push(check);
      } else if (name === "manual-reason" || name === "manual-acceptance") {
        const key = name.slice("manual-".length);
        definition.manual ??= {};
        if (key in definition.manual) fail(node, `${id}: duplicate !${name}`);
        definition.manual[key] = value.slice(name.length + 1).trim();
        if (children.length) fail(node, `${id}: !${name} must be a single paragraph`);
      } else if (name === "evidence") {
        const link = fieldValue(node, name, "link");
        if (!link || definition.evidence) fail(node, `${id}: use one !evidence link`);
        else definition.evidence = localTarget(path, link.url);
        if (children.length) fail(node, `${id}: !evidence must be a single link`);
      } else {
        fail(node, `${id}: unknown or misplaced rule field ${value.split(/\s/)[0]}`);
      }
    }

    for (const child of body) {
      if (child.type === "paragraph" && !text(child).startsWith("!")) {
        assertions.push(text(child));
      } else if (child.type === "paragraph") {
        field(child);
      } else if (child.type === "list") {
        for (const item of child.children) {
          const [paragraph, ...nested] = item.children;
          if (paragraph.type !== "paragraph") fail(item, `${id}: expected a rule field`);
          else field(paragraph, nested);
        }
      } else fail(child, `${id}: expected rule prose or a !field`);
    }
    if (assertions.length) definition.assertion = assertions.join("\n\n");
    definitions.push(definition);
  }

  function links(node) {
    const url = node.type === "linkReference" ? linkDefinitions.get(node.identifier) : node.url;
    if ((node.type === "link" || node.type === "linkReference") && url) {
      try {
        const target = localTarget(path, url);
        if (target?.anchor.startsWith("rule-"))
          references.push({ ...target, line: node.position.start.line });
      } catch {
        fail(node, "invalid rule link encoding");
      }
    }
    for (const child of node.children ?? []) links(child);
  }

  function misplacedFields(node) {
    if (node.type === "paragraph" && marker.test(text(node)))
      fail(node, "rule fields must be inside a rule blockquote");
    for (const child of node.children ?? []) misplacedFields(child);
  }

  for (const [index, node] of nodes.entries()) {
    const anchoredId = /^<a id="rule-([a-z][a-z0-9-]*)"><\/a>$/.exec(anchorText(node))?.[1];
    const next = nodes[index + 1];
    if (
      anchoredId &&
      (next?.type !== "blockquote" ||
        fieldValue(next.children[0], "rule-id", "inlineCode")?.value !== anchoredId)
    )
      fail(node, `rule-${anchoredId}: anchor requires its matching !rule-id definition`);
    if (node.type === "blockquote" && text(node.children[0]).startsWith("!")) {
      try {
        parseDefinition(node, nodes[index - 1]);
      } catch (error) {
        fail(node, `invalid rule definition: ${error.message}`);
      }
    } else misplacedFields(node);
    links(node);
  }
  return { definitions, references, failures };
}
