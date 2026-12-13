import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createSecurityWindowClient } from "@/features/security/windowClient";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const lease = { panelId: "settings-view:test", windowId: "satellite", generation: 4 };

it("keeps proofs and setup replies on direct native IPC and rejects disposed delivery", async () => {
  const client = createSecurityWindowClient({ windowId: "satellite", document: "current" });
  const proof = { password: "private-password", code: "123456", system: false, recovery: "" };
  vi.mocked(invoke).mockResolvedValueOnce({ id: "setup", recoveryKey: "private-recovery" });
  expect(await client.request(lease, { action: "disable", proof })).toEqual({
    id: "setup",
    recoveryKey: "private-recovery",
  });
  expect(invoke).toHaveBeenCalledWith("panel_window_security", {
    document: "current",
    lease,
    request: { action: "disable", proof },
  });
  let resolve!: (value: unknown) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const late = client.request(lease, { action: "cancel" });
  client.dispose();
  resolve({ recoveryKey: "late-private-recovery" });
  await expect(late).rejects.toThrow("disposed");
  const count = vi.mocked(invoke).mock.calls.length;
  await expect(client.request(lease, { action: "lock" })).rejects.toThrow("disposed");
  expect(invoke).toHaveBeenCalledTimes(count);
});
