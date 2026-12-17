import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { ProcessesPage } from "@/features/monitor/ProcessesPage";
import * as sampling from "@/features/monitor/processes/runtime/sampling";
import { api } from "@/lib/api/ipc";
import { useSsh } from "@/store/session/ssh";

it("only acquires a process sampler once the requested session is present", async () => {
  useSsh.setState({ sessions: [] });
  const acquire = vi.spyOn(sampling, "acquireProcessSampler");
  const read = vi.spyOn(api, "remoteProcesses").mockResolvedValue([]);
  render(<ProcessesPage sessionId="pending" />);
  expect(screen.getByText("Session ended")).toBeTruthy();
  expect(acquire).not.toHaveBeenCalled();
  act(() =>
    useSsh.setState({
      sessions: [
        {
          id: "pending",
          hostId: "h",
          title: "Test",
          address: "host",
          cols: 80,
          rows: 24,
          connectedAt: 1,
        },
      ],
    }),
  );
  await waitFor(() => expect(read).toHaveBeenCalledWith("pending"));
  expect(acquire).toHaveBeenCalledOnce();
  expect(screen.queryByText("Session ended")).toBeNull();
});
