import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { parseSyntaxResult } from "@/lib/plugins/editor/syntax";

const root = "tests/fixtures/syntax-provider";
const source = "const value = 42;\n".repeat(2000);

function runPlugin() {
  const child = spawn(process.execPath, [`${root}/index.mjs`], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const reader = createInterface({ input: child.stdout!, crlfDelay: Infinity });
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  let sequence = 0;
  const pages: Record<string, unknown>[] = [];
  reader.on("line", (line) => {
    const message = JSON.parse(line);
    if (message.method === "editor.readRange") {
      pages.push(message.params);
      const { offset, limit } = message.params;
      const text = source.slice(offset, offset + limit);
      child.stdin!.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          result: {
            schemaVersion: 1,
            tabId: message.params.tabId,
            documentId: message.params.documentId,
            version: message.params.version,
            offset,
            totalLength: source.length,
            text,
            nextOffset: offset + text.length < source.length ? offset + text.length : null,
          },
        })}\n`,
      );
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });
  const request = (method: string, params: Record<string, unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  return { child, request, pages };
}

describe("syntax provider host protocol", () => {
  it("accepts inline and paged window tokens from a real stdio provider", async () => {
    const { child, request, pages } = runPlugin();
    try {
      expect(
        await request("initialize", { apiVersion: 1, pluginId: "syntax-protocol-fixture" }),
      ).toEqual({
        ok: true,
      });
      const inline = (await request("command.run", {
        command: "highlight",
        input: {
          mode: "inline",
          source: 'const answer = 42;\nconsole.log("hello");',
          document: { tabId: "e2e", documentId: "doc", version: 1, path: "/a.js", name: "a.js" },
          extensions: ["js"],
          _locale: "en-US",
        },
      })) as { tokens: Array<{ type: string }> };
      expect(inline.tokens.some((token) => token.type === "keyword")).toBe(true);
      const inlineLarge = (await request("command.run", {
        command: "highlight",
        input: {
          mode: "inline",
          source: "const value = 42;\n".repeat(2000),
          document: {
            tabId: "e2e",
            documentId: "doc",
            version: 1,
            path: "/large.js",
            name: "large.js",
          },
          extensions: ["js"],
          _locale: "en-US",
        },
      })) as { tokens: Array<{ start: number; end: number; type: string }> };
      expect(() =>
        parseSyntaxResult(inlineLarge, "const value = 42;\n".repeat(2000)),
      ).not.toThrow();
      const windowed = (await request("command.run", {
        command: "highlight",
        input: {
          mode: "window",
          source: null,
          document: {
            tabId: "e2e",
            documentId: "doc",
            version: 1,
            path: "/large.js",
            name: "large.js",
          },
          extensions: ["js"],
          range: { offset: 0, length: 32_768 },
          _locale: "en-US",
        },
      })) as { tokens: Array<{ start: number; end: number; type: string }> };
      expect(() => parseSyntaxResult(windowed, source.slice(0, 32_768))).not.toThrow();
      expect(windowed.tokens.length).toBeGreaterThan(100);
      expect(windowed.tokens[0]).toEqual({ start: 0, end: 5, type: "keyword" });
      expect(windowed.tokens.every((token) => token.end <= 32_768)).toBe(true);
      expect(pages).toEqual([
        { tabId: "e2e", documentId: "doc", version: 1, offset: 0, limit: 16_384 },
        { tabId: "e2e", documentId: "doc", version: 1, offset: 16_384, limit: 16_384 },
      ]);
      expect(await request("shutdown", {})).toBeNull();
    } finally {
      child.stdin!.end();
    }
  });
});
