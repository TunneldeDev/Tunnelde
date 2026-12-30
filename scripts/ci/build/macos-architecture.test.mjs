import assert from "node:assert/strict";
import test from "node:test";
import { assertMachOArchitecture } from "./macos-architecture.mjs";

test("accepts the Mach-O descriptions emitted for both macOS architectures", () => {
  assert.doesNotThrow(() =>
    assertMachOArchitecture("Mach-O 64-bit arm64 executable, flags:<NOUNDEFS>", "arm64"),
  );
  assert.doesNotThrow(() =>
    assertMachOArchitecture("Mach-O 64-bit x86_64 executable, flags:<NOUNDEFS>", "x86_64"),
  );
});

test("rejects a different Mach-O architecture and unsupported targets", () => {
  assert.throws(
    () => assertMachOArchitecture("Mach-O 64-bit arm64 executable", "x86_64"),
    /Expected x86_64 Mach-O executable/,
  );
  assert.throws(
    () => assertMachOArchitecture("Mach-O 64-bit arm64 executable", "aarch64"),
    /Unsupported macOS architecture/,
  );
});
