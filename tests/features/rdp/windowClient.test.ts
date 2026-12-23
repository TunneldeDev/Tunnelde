import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createRdpWindowClient } from "@/features/rdp/windowClient";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

it("carries input epochs and cancellation through the current moved-window document and lease", async () => {
  const client = createRdpWindowClient({ windowId: "satellite", document: "current" });
  const lease = { panelId: "rdp:session", windowId: "satellite", generation: 4 };
  await client.input(lease, 2, { kind: "secureAttention" }, 3);
  expect(invoke).toHaveBeenCalledWith("panel_window_rdp", {
    document: "current",
    request: {
      action: "input",
      lease,
      generation: 2,
      inputEpoch: 3,
      request: { kind: "secureAttention" },
    },
  });
  await client.disconnect(lease);
  expect(invoke).toHaveBeenCalledWith("panel_window_rdp", {
    document: "current",
    request: { action: "disconnect", lease },
  });
  client.dispose();
  await expect(client.disconnect(lease)).rejects.toThrow("disposed");
  expect(invoke).toHaveBeenCalledTimes(2);
});
