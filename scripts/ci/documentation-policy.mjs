import { fromMarkdown } from "mdast-util-from-markdown";

function plainText(node) {
  if (node.type === "code" || node.type === "html") return "";
  if (typeof node.value === "string") return node.value;
  return (node.children ?? []).map(plainText).join(" ");
}

const prescriptions = [
  {
    label: "personal coding-model restriction",
    pattern:
      /(?:coding\s+(?:sub)?agents?|(?:sub)?agents?\s+(?:that\s+)?(?:code|implement))\s+(?:may\s+(?:use|run)\s+only|must\s+(?:only\s+)?(?:use|run)|can\s+only\s+use)|(?:编码|编程|实现)\s*(?:subagent|agent|子代理|代理)[\s\S]{0,60}?(?:只可使用|只能使用|必须使用)|(?:developer|contributor)[\s\S]{0,30}?\bmust\s+use\s+(?:the\s+)?(?:maintainer['’]s?\s+)?(?:preferred|personal)\s+model/i,
  },
  {
    label: "personal agent hierarchy",
    pattern:
      /(?:coordinating|orchestrating)\s+(?:reviewer|agent)\s+(?:must|remains?\s+responsible)|(?:协调|编排)(?:审查者|代理|agent)\s*(?:必须|负责|对[\s\S]{0,30}?负责)/i,
  },
  {
    label: "session-specific release cadence",
    pattern:
      /(?:publish|release)\s+(?:a\s+)?beta\s+after\s+(?:roughly\s+|every\s+)?(?:one\s+to\s+three|\d+\s*(?:to|-|–)\s*\d+)\s+(?:coherent\s+)?features|(?:每|约)?\s*(?:完成)?\s*(?:一至三个|\d+\s*至\s*\d+个)[\s\S]{0,20}?功能[\s\S]{0,20}?发布[\s\S]{0,10}?beta/i,
  },
  {
    label: "personal machine path",
    pattern: /(?:\/Users\/|[A-Z]:\\Users\\)[A-Za-z0-9_.-]+(?:\/|\\)/,
  },
];

export function documentationPolicyViolations(markdown) {
  const findings = [];
  function visit(node) {
    if (node.type === "paragraph" || node.type === "heading") {
      const text = plainText(node).replace(/\s+/g, " ").trim();
      for (const { label, pattern } of prescriptions) {
        if (pattern.test(text)) findings.push({ label, line: node.position.start.line });
      }
      return;
    }
    for (const child of node.children ?? []) visit(child);
  }
  visit(fromMarkdown(markdown));
  return findings;
}
