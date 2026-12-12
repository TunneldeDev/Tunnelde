import { describe, expect, it } from "vitest";

import {
  normalizeBlocks,
  normalizeRefreshInterval,
  normalizeResult,
  viewTitle,
} from "@/lib/plugins/workspace/pluginView";

describe("normalizeBlocks", () => {
  it("mount controls are native, unique and discard plugin-supplied executable fields", () => {
    expect(
      normalizeBlocks([{ type: "mounts", command: "unsafe", owner: "other" }, { type: "mounts" }]),
    ).toEqual([{ type: "mounts" }]);
  });
  it("keeps one shared-mount block without changing the legacy block", () => {
    expect(
      normalizeBlocks([
        { type: "sharedMounts", method: "mounts.runtime.start", hostId: "injected" },
        { type: "sharedMounts" },
        { type: "mounts" },
      ]),
    ).toEqual([{ type: "sharedMounts" }, { type: "mounts" }]);
  });
  it("keeps known blocks in order", () => {
    const blocks = normalizeBlocks([
      { type: "heading", text: "Title" },
      { type: "text", text: "Body" },
      { type: "kv", items: [{ label: "a", value: "1" }] },
      { type: "table", columns: ["x", "y"], rows: [["1", "2"]] },
    ]);

    expect(blocks.map((block) => block.type)).toEqual(["heading", "text", "kv", "table"]);
  });

  it("normalizes opt-in refresh intervals within the host safety bounds", () => {
    expect(normalizeRefreshInterval(15_000)).toBe(15_000);
    for (const value of [4_999, 120_001, 15_000.5, "15000", null])
      expect(normalizeRefreshInterval(value)).toBeNull();
  });

  it("drops unknown and malformed blocks", () => {
    const blocks = normalizeBlocks([
      { type: "button", text: "nope" },
      null,
      "string",
      { type: "heading" },
      { type: "table", columns: [], rows: [] },
      { type: "kv", items: [] },
    ]);
    expect(blocks).toEqual([]);
  });

  it("pads and trims table rows to the column count", () => {
    const [table] = normalizeBlocks([
      { type: "table", columns: ["a", "b"], rows: [["1"], ["1", "2", "3"]] },
    ]);
    expect(table).toEqual({
      type: "table",
      columns: ["a", "b"],
      rows: [
        ["1", ""],
        ["1", "2"],
      ],
    });
  });

  it("caps oversized input", () => {
    const blocks = normalizeBlocks(
      Array.from({ length: 200 }, (_, index) => ({ type: "text", text: `line ${index}` })),
    );
    expect(blocks).toHaveLength(100);
  });

  it("reads the optional title", () => {
    expect(viewTitle({ title: "Panel" })).toBe("Panel");
    expect(viewTitle(null)).toBe("");
    expect(viewTitle({ title: 42 })).toBe("");
  });

  it("normalizes interactive forms without accepting duplicate ids or executable content", () => {
    const form = {
      type: "form",
      id: "tool",
      fields: [
        { id: "source", type: "textarea", label: "Source", value: "  a\n  " },
        { id: "source", type: "text", label: "Duplicate" },
        { id: "constructor", type: "text", label: "Unsafe" },
        { id: "html", type: "html", label: "Unsupported" },
        {
          id: "unit",
          type: "select",
          label: "Unit",
          value: "bad",
          options: [
            { value: "s", label: "Seconds" },
            { value: "s", label: "Duplicate" },
          ],
        },
      ],
      actions: [
        { id: "run", label: "Run", command: "run", refreshOnSuccess: true },
        { id: "run", label: "Again", command: "run" },
      ],
    };
    const blocks = normalizeBlocks([form, form]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      type: "form",
      fields: [
        { id: "source", value: "  a\n  " },
        { id: "unit", value: "s", options: [{ value: "s", label: "Seconds" }] },
      ],
      actions: [{ id: "run", label: "Run", command: "run", refreshOnSuccess: true }],
    });
  });

  it("normalizes multiselect values in declared option order and drops unknown entries", () => {
    const value = (raw: unknown) => {
      const [block] = normalizeBlocks([
        {
          type: "form",
          id: "f",
          fields: [
            {
              id: "hosts",
              type: "multiselect",
              label: "Hosts",
              value: raw,
              options: [
                { value: "b", label: "B" },
                { value: "a", label: "A" },
              ],
            },
          ],
          actions: [{ id: "save", label: "Save", command: "save" }],
        },
      ]);
      if (block?.type !== "form") throw new Error("expected a form");
      return block.fields[0]!.value;
    };
    expect(value('["a","b","a","missing"]')).toBe('["b","a"]');
    expect(value('["a"]')).toBe('["a"]');
    expect(value("not json")).toBe("[]");
    expect(value('{"a":true}')).toBe("[]");
    expect(value(["a"])).toBe('["a"]');
    expect(value(42)).toBe("[]");
    expect(
      normalizeBlocks([
        {
          type: "form",
          id: "empty",
          fields: [{ id: "hosts", type: "multiselect", label: "Hosts", value: "[]" }],
          actions: [{ id: "save", label: "Save", command: "save" }],
        },
      ]),
    ).toMatchObject([{ type: "form", id: "empty", fields: [] }]);
  });

  it("preserves large result formatting and rejects oversized output without silent truncation", () => {
    const source = "  " + "x".repeat(12000) + "\n";
    expect(normalizeResult({ text: source, title: "Output" })).toEqual({
      text: source,
      title: "Output",
      error: false,
    });
    expect(normalizeResult({ text: "Failure", error: true }).error).toBe(true);
    expect(normalizeResult({ legacy: "value" }).text).toBe('{\n  "legacy": "value"\n}');
    expect(() => normalizeResult({ text: "中".repeat(400000) })).toThrow("resultTooLarge");
  });
});
