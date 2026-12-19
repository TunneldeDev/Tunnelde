import { expect, it } from "vitest";
import { validHost, validPort } from "@/features/connect/methods/validation";

it("accepts only bare DNS names and IP literals", () => {
  for (const host of [
    "desktop",
    "lab-1.EXAMPLE",
    "127.0.0.1",
    "::1",
    "2001:db8::2",
    "::ffff:192.0.2.1",
  ])
    expect(validHost(host), host).toBe(true);
  for (const host of [
    "",
    "-ssh",
    "a;cmd",
    "a b",
    "x\n",
    "a..b",
    "user@host",
    "rdp://host",
    "host:3389",
    "192.168.1.999",
    "127.1",
    "0x7f.0.0.1",
    "0177.0.0.1",
    "[::1]",
    "::x",
    "fe80::1%eth0",
    "a".repeat(64),
  ])
    expect(validHost(host), host).toBe(false);
});

it("rejects partial parses and out-of-range ports", () => {
  for (const port of ["1", "23", "65535"]) expect(validPort(port)).toBe(true);
  for (const port of ["", "0", "023", "1e3", "+23", "1.2", " 23", "23/", "65536"])
    expect(validPort(port), port).toBe(false);
});
