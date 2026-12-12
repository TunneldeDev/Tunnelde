import assert from "node:assert/strict";
import test from "node:test";

import { findVulnerableGlibPackages } from "./check-glib-security.mjs";

test("rejects vulnerable glib versions", () => {
  assert.deepEqual(
    findVulnerableGlibPackages([
      { name: "glib", version: "0.18.5" },
      { name: "glib", version: "0.19.9" },
    ]).map((pkg) => pkg.version),
    ["0.18.5", "0.19.9"],
  );
});

test("accepts the glib security floor and later versions", () => {
  assert.deepEqual(
    findVulnerableGlibPackages([
      { name: "glib", version: "0.20.0" },
      { name: "glib", version: "0.22.11" },
      { name: "glib-sys", version: "0.18.1" },
    ]),
    [],
  );
});
