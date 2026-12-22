// Release workflows import this module without installing package dependencies.
const TRAILER = /^(BREAKING CHANGE|[A-Za-z][A-Za-z0-9-]*)(?::(?:[ \t]+(.*)|$)|[ \t]+(#\S.*))$/;
const VOID_HTML = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;

function plainLines(lines) {
  let fence;
  let html;
  let depth = 0;
  let comment = false;
  return lines.map((line) => {
    const boundary = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        boundary?.[1][0] === fence[0] &&
        boundary[1].length >= fence.length &&
        !boundary[2].trim()
      )
        fence = undefined;
      return null;
    }
    if (!html && !comment && boundary) {
      fence = boundary[1];
      return null;
    }
    if (!html && /^ {0,3}<!--/.test(line)) comment = true;
    if (comment) {
      if (line.includes("-->")) comment = false;
      return null;
    }
    if (!html) {
      const tag = /^ {0,3}<([A-Za-z][\w-]*)(?=[\s/>])/.exec(line)?.[1];
      if (tag) {
        html = tag.toLowerCase();
        depth = 0;
      }
    }
    if (html) {
      for (const tag of line.matchAll(/<(\/?)([A-Za-z][\w-]*)\b[^>]*>/g)) {
        if (tag[2].toLowerCase() !== html) continue;
        if (tag[1]) depth--;
        else if (!VOID_HTML.test(html) && !tag[0].endsWith("/>")) depth++;
      }
      if (depth <= 0) html = undefined;
      return null;
    }
    return line;
  });
}

function parseTrailers(paragraph) {
  const trailers = [];
  for (const line of paragraph) {
    const match = TRAILER.exec(line);
    if (match) {
      trailers.push({ token: match[1], value: match[2] ?? match[3] ?? "" });
    } else {
      trailers.at(-1).value += `\n${line}`;
    }
  }
  return trailers;
}

function hasBreakingFooter(lines) {
  // Only the trailing sequence of trailer paragraphs counts. Unindented values
  // may span lines in the same paragraph. Blank-separated indented paragraphs
  // continue the preceding value. Body paragraphs, fences and imported HTML
  // blocks end a candidate section. This is intentionally not a Markdown parser.
  let trailers = [];
  let paragraph = [];
  let separated = false;
  for (const line of [...plainLines(lines), ""]) {
    if (line !== null && line.trim()) {
      paragraph.push(line);
      continue;
    }
    if (paragraph.length) {
      if (separated && TRAILER.test(paragraph[0])) {
        trailers.push(...parseTrailers(paragraph));
      } else if (trailers.length && paragraph.every((value) => /^[ \t]/.test(value))) {
        trailers.at(-1).value += `\n\n${paragraph.join("\n")}`;
      } else {
        trailers = [];
      }
      paragraph = [];
    }
    if (line === null) trailers = [];
    separated = line !== null;
  }
  return trailers.some(({ token, value }) => /^BREAKING[ -]CHANGE$/.test(token) && value.trim());
}

export function parseCommit(message) {
  const [first, ...body] = message.replace(/\r\n?/g, "\n").split("\n");
  const subject = first.replace(/\s*\(#\d+\)$/, "");
  const match = /^(\w+)(?:\(([^)]+)\))?(!)?:[ \t]+(\S.*)$/.exec(subject);
  return {
    subject,
    type: match?.[1],
    scope: match?.[2] || "",
    title: (match?.[4] || subject).trim(),
    breaking: Boolean(match?.[3]) || hasBreakingFooter(body),
  };
}
