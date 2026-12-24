import { expect, it } from "vitest";
import { remoteDesktopTitle } from "@/lib/session/workspace/remoteDesktopTitle";

it.each([
  ["desktop.EXAMPLE", 3389, "desktop.EXAMPLE:3389"],
  ["127.0.0.1", 43389, "127.0.0.1:43389"],
  ["::1", 43389, "[::1]:43389"],
  ["[::1]", 43389, "[::1]:43389"],
  ["2001:0DB8::24", "3391", "[2001:0DB8::24]:3391"],
  ["::ffff:192.0.2.1", 3389, "[::ffff:192.0.2.1]:3389"],
  ["", "", ":"],
  ["desk-", "04", "desk-:04"],
  ["::", "", "[::]:"],
])("presents %s and port %s without changing the input", (host, port, expected) => {
  const target = Object.freeze({ host, port });
  expect(remoteDesktopTitle(target)).toBe(expected);
  expect(target).toEqual({ host, port });
});
