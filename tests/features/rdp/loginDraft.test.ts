import { describe, expect, it } from "vitest";
import { isLoginDraft } from "@/features/rdp/loginDraft";

const draft = { host: "rdp.", port: "0", username: "", domain: "" };

describe("RDP handoff form text", () => {
  it("accepts unfinished bounded input without admitting it as a connection", () => {
    expect(isLoginDraft(draft)).toBe(true);
    expect(isLoginDraft({ ...draft, host: "", port: "" })).toBe(true);
  });

  it.each([
    { field: "host", max: 253 },
    { field: "port", max: 5 },
    { field: "username", max: 512 },
    { field: "domain", max: 255 },
  ])("enforces the $field bound", ({ field, max }) => {
    expect(isLoginDraft({ ...draft, [field]: "a".repeat(max) })).toBe(true);
    expect(isLoginDraft({ ...draft, [field]: "a".repeat(max + 1) })).toBe(false);
  });

  it.each([
    null,
    [],
    { ...draft, port: 3389 },
    { host: "rdp.test" },
    { ...draft, password: "forbidden" },
  ])("rejects malformed or additional fields", (value) => expect(isLoginDraft(value)).toBe(false));
});
