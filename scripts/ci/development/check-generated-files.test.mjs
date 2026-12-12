import assert from "node:assert/strict";
import test from "node:test";
import { generatedFileFailures } from "./check-generated-files.mjs";

test("accepts ignored, untracked generated files with the standard suffix", () => {
  assert.deepEqual(
    generatedFileFailures(["src/example.gen.ts"], new Set(), new Set(["src/example.gen.ts"])),
    [],
  );
});

test("rejects generated files with inconsistent names or Git tracking", () => {
  assert.deepEqual(
    generatedFileFailures(
      ["src/example.ts", "src/other.gen.ts"],
      new Set(["src/other.gen.ts"]),
      new Set(),
    ),
    [
      "src/example.ts: generated file must use the .gen.<suffix> name",
      "src/example.ts: generated file is not ignored by Git",
      "src/other.gen.ts: generated file is tracked by Git",
      "src/other.gen.ts: generated file is not ignored by Git",
    ],
  );
});
