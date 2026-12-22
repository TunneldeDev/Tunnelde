import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useRdpSavedPassword } from "@/features/rdp/useRdpSavedPassword";
import { rdpApi } from "@/lib/api/rdp";

const target = {
  hostId: "saved",
  protocol: "rdp",
  host: "rdp.test",
  port: 3389,
  username: "alex",
} as const;
const identity = { api: rdpApi, target, securityVersion: 0 };

describe("RDP saved-password availability", () => {
  it("requires a confirmed read or write and removes the hint after an explicit clear or read miss", () => {
    const f = renderHook(() => useRdpSavedPassword(identity, "QA", true));
    expect(f.result.current.available).toBe(false);
    expect(f.result.current.missing).toBe(false);
    act(() => f.result.current.confirm("QA", true));
    expect(f.result.current.available).toBe(true);
    act(() => f.result.current.invalidate());
    expect(f.result.current.available).toBe(false);
    act(() => f.result.current.confirm("QA", true));
    act(() => f.result.current.confirm("QA", false));
    expect(f.result.current.available).toBe(false);
    expect(f.result.current.missing).toBe(true);
    act(() => f.result.current.confirm("QA", true));
    expect(f.result.current.missing).toBe(false);
  });

  it.each(["identity", "domain", "generation", "remember"])(
    "invalidates confirmation when %s changes",
    (change) => {
      const initial = { identity, domain: "QA", remember: true };
      const f = renderHook((p) => useRdpSavedPassword(p.identity, p.domain, p.remember), {
        initialProps: initial,
      });
      act(() => f.result.current.confirm("QA", true));
      expect(f.result.current.available).toBe(true);
      f.rerender({
        identity: {
          ...identity,
          target: change === "identity" ? { ...target } : target,
          securityVersion: change === "generation" ? 1 : 0,
        },
        domain: change === "domain" ? "OTHER" : "QA",
        remember: change !== "remember",
      });
      expect(f.result.current.available).toBe(false);
    },
  );
});
