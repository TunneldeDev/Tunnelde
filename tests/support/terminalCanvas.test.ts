import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";

// Run the same browser probe from representative package locations on either platform.
function probe(filename: string, type = "2d") {
  return runInNewContext(
    "canvas.getContext(type)",
    { canvas: document.createElement("canvas"), type },
    { filename },
  );
}

it.each([
  "/repo/node_modules/@xterm/xterm/lib/xterm.js",
  "D:\\repo\\node_modules\\@xterm\\addon-webgl\\lib\\addon-webgl.js",
  "/repo/node_modules/.pnpm/@xterm+xterm@6/node_modules/@xterm/xterm/lib/xterm.js",
])("limits xterm to the measurement context for %s", (path) => {
  expect(probe(path)?.measureText("W").width).toBe(0);
  expect(probe(path, "webgl2")).toBeNull();
});

it("keeps native receiver checks for unrelated canvas callers", () => {
  const { getContext } = HTMLCanvasElement.prototype;
  expect(() =>
    runInNewContext(
      'getContext.call({}, "2d")',
      { getContext },
      {
        filename: "/repo/node_modules/@xterm-other/editor/index.js",
      },
    ),
  ).toThrow(expect.objectContaining({ name: "TypeError" }));
});
