import { describe, expect, it, vi } from "vitest";
import { rdpApi } from "@/lib/api/rdp";
import { diagnosticInvoke } from "@/lib/api/diagnosticInvoke";

vi.mock("@/lib/api/diagnosticInvoke", () => ({ diagnosticInvoke: vi.fn() }));

describe("native RDP binary IPC", () => {
  it("converts the Tauri raw response ArrayBuffer into framebuffer bytes", async () => {
    vi.mocked(diagnosticInvoke).mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
    expect(await rdpApi.frame("desktop", 2, 9)).toEqual(new Uint8Array([1, 2, 3]));
    expect(diagnosticInvoke).toHaveBeenCalledWith("rdp_frame", {
      sessionId: "desktop",
      generation: 2,
      after: 9,
    });
  });
  it("carries the captured input epoch across delayed native IPC", async () => {
    await rdpApi.input("desktop", 2, { kind: "secureAttention" }, 3);
    expect(diagnosticInvoke).toHaveBeenCalledWith("rdp_input", {
      sessionId: "desktop",
      generation: 2,
      inputEpoch: 3,
      request: { kind: "secureAttention" },
    });
  });
});
