import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionClientsView } from "@/features/settings/components/ConnectionClientsView";
import i18n from "@/i18n/i18n";
import type {
  ClientAction,
  ClientSettings,
  ExternalMethod,
} from "@/lib/api/connections/clients";

const methods: ExternalMethod[] = ["ssh", "vnc", "telnet", "rdp", "serial"];
const busyGuard = vi.fn();

function fixture() {
  const run = vi.fn(async (
    method: ExternalMethod,
    action: ClientAction,
  ): Promise<ClientSettings> => ({
    client: {
      name: method === "vnc" ? "TigerVNC" : method === "rdp" ? "Remmina" : "PuTTY",
      installed: true,
      selected: action !== "automatic",
      path: action === "choose" ? "/custom/" + method : "/usr/bin/" + method,
      devices: [],
      rates: [],
    },
    source: "/usr/bin/apt install " + method,
    manual: false,
    started: action === "install",
  }));
  return { run, busyGuard };
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  busyGuard.mockClear();
});

describe("external connection client settings", () => {
  it("finishes detection after the settings view becomes inactive and active again", async () => {
    const owner = fixture();
    let finish!: (result: ClientSettings) => void;
    const pending = new Promise<ClientSettings>((resolve) => { finish = resolve; });
    owner.run.mockReturnValueOnce(pending);
    const view = render(<ConnectionClientsView run={owner.run} useBusyGuard={busyGuard} />);
    await waitFor(() => expect(owner.run).toHaveBeenCalledTimes(1));
    view.rerender(<ConnectionClientsView run={owner.run} live={false} useBusyGuard={busyGuard} />);
    view.rerender(<ConnectionClientsView run={owner.run} live useBusyGuard={busyGuard} />);
    await act(async () => finish({
      client: { name: "old", installed: false, selected: false, path: null, devices: [], rates: [] },
      source: "old",
      manual: true,
      started: false,
    }));
    await waitFor(() => expect(owner.run).toHaveBeenCalledTimes(methods.length + 1));
    expect(screen.queryByText("old")).toBeNull();
    const ssh = within(screen.getByRole("region", { name: /SSH/ }));
    expect((ssh.getByRole("button", { name: "Choose and use executable" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(ssh.getByRole("button", { name: "Choose and use executable" }));
    await waitFor(() => expect(owner.run).toHaveBeenLastCalledWith("ssh", "choose"));
  });

  it("detects and displays every protocol path and install source", async () => {
    const owner = fixture();
    render(<ConnectionClientsView run={owner.run} useBusyGuard={busyGuard} />);
    await waitFor(() => expect(owner.run).toHaveBeenCalledTimes(methods.length));
    for (const method of methods) {
      expect(owner.run).toHaveBeenCalledWith(method, "detect");
      expect(screen.getByText("/usr/bin/" + method)).toBeTruthy();
    }
    expect(screen.getByText(/apt install ssh/)).toBeTruthy();
    expect(busyGuard).toHaveBeenCalledWith(true);
  });

  it("saves a selected executable, restores automatic detection and starts explicit install", async () => {
    const owner = fixture();
    render(<ConnectionClientsView run={owner.run} useBusyGuard={busyGuard} />);
    const ssh = within(screen.getByRole("region", { name: /SSH/ }));
    const choose = await ssh.findByRole("button", { name: "Choose and use executable" });
    fireEvent.click(choose);
    await waitFor(() => expect(owner.run).toHaveBeenCalledWith("ssh", "choose"));
    await waitFor(() => expect(screen.getByText("/custom/ssh")).toBeTruthy());

    fireEvent.click(ssh.getByRole("button", { name: "Use automatic detection" }));
    await waitFor(() => expect(owner.run).toHaveBeenCalledWith("ssh", "automatic"));
    fireEvent.click(ssh.getByRole("button", { name: "Install client…" }));
    await waitFor(() => expect(owner.run).toHaveBeenCalledWith("ssh", "install"));
    expect(await ssh.findByText(/Installation started/)).toBeTruthy();
  });
});
