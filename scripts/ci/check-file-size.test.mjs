import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("./check-file-size.mjs", import.meta.url));

test("source limit accepts 600 lines and rejects 601 even without a final newline", (context) => {
  const cwd = mkdtempSync(join(tmpdir(), "tunnelde-file-size-"));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  const path = join(cwd, "source.ts");
  const run = () => spawnSync(process.execPath, [checker], { cwd, encoding: "utf8" });
  for (const newline of ["", "\n"]) {
    writeFileSync(path, `${Array(600).fill("// line").join("\n")}${newline}`);
    assert.equal(run().status, 0);
    writeFileSync(path, `${Array(601).fill("// line").join("\n")}${newline}`);
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /601 source\.ts/);
  }
});

test("stylesheet files are included in the source size limit", (context) => {
  const cwd = mkdtempSync(join(tmpdir(), "tunnelde-file-size-"));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "styles.css"), Array(601).fill("/* line */").join("\n"));

  const result = spawnSync(process.execPath, [checker], { cwd, encoding: "utf8" });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /601 styles\.css/);
});
