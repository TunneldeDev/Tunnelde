import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionClientsView } from "@/features/settings/components/ConnectionClientsView";
import i18n from "@/i18n/i18n";
import type { ClientAction, ClientSettings, ExternalMethod } from "@/lib/api/connections/clients";

const methods: ExternalMethod[] = ["vnc", "telnet", "rdp", "serial"];
const busyGuard = vi.fn();

function result(method: ExternalMethod, action: ClientAction): ClientSettings {
  return {
    client: {
      name: method === "vnc" ? "TigerVNC" : method === "rdp" ? "Remmina" : "PuTTY",
      installed: true,
      selected: action !== "automatic",
      path: action === "choose" ? "/custom/" + method : "/usr/bin/" + method,
      devices: [],
      rates: [],
    },
    source:
      method === "rdp"
        ? "https://remmina.org/how-to-install-remmina/"
        : "/usr/bin/apt install " + method,
    manual: method === "rdp",
    started: action === "install",
  };
}

function fixture() {
  const run = vi.fn(async (method: ExternalMethod, action: ClientAction) => result(method, action));
  return { run, busyGuard };
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  busyGuard.mockClear();
});

describe("external connection client settings", () => {
  it("keeps failed checks with each protocol until that protocol recovers", async () => {
    const { run } = fixture();
    run
      .mockRejectedValueOnce(new Error("VNC check failed"))
      .mockRejectedValueOnce(new Error("TELNET check failed"));
    render(<ConnectionClientsView run={run} useBusyGuard={busyGuard} />);
    await screen.findByText("/usr/bin/serial");
    const telnet = within(screen.getByRole("region", { name: "TELNET" }));
    const vnc = within(screen.getByRole("region", { name: "VNC" }));
    expect(telnet.queryByText("Checking client…")).toBeNull();
    expect(telnet.getByRole("alert").textContent).toContain("TELNET check failed");
    expect(vnc.getByRole("alert").textContent).toContain("VNC check failed");

    fireEvent.click(telnet.getByRole("button", { name: "Detect again" }));
    await telnet.findByText("/usr/bin/telnet");
    expect(telnet.queryByRole("alert")).toBeNull();
    expect(vnc.getByRole("alert").textContent).toContain("VNC check failed");
    expect(run).toHaveBeenCalledTimes(methods.length + 1);
    expect(busyGuard).toHaveBeenLastCalledWith(false);
  });

  it("replaces stale installation and detection messages during a recheck and on failure", async () => {
    const { run } = fixture();
    render(<ConnectionClientsView run={run} useBusyGuard={busyGuard} />);
    await screen.findByText("/usr/bin/serial");
    const telnet = within(screen.getByRole("region", { name: "TELNET" }));
    fireEvent.click(telnet.getByRole("button", { name: "Install client…" }));
    await telnet.findByText(/Installation started/);

    let fail!: (reason: Error) => void;
    run.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    fireEvent.click(telnet.getByRole("button", { name: "Detect again" }));
    expect(telnet.queryByText(/Installation started/)).toBeNull();
    expect(telnet.getByRole("status").textContent).toContain("Checking client");
    expect(busyGuard).toHaveBeenLastCalledWith(true);
    await act(async () => fail(new Error("Could not check path")));
    expect(telnet.getByRole("alert").textContent).toContain("Could not check path");
    expect(telnet.queryByText(/Detected PuTTY|Checking client|Installation started/)).toBeNull();
    expect(busyGuard).toHaveBeenLastCalledWith(false);
  });

  it("distinguishes opening the official guide from installing a package and from cancellation", async () => {
    const { run } = fixture();
    render(<ConnectionClientsView run={run} useBusyGuard={busyGuard} />);
    await screen.findByText("/usr/bin/serial");
    const rdp = within(screen.getByRole("region", { name: "RDP" }));
    expect(rdp.queryByRole("button", { name: "Install client…" })).toBeNull();
    const open = rdp.getByRole("button", { name: "Open official guide…" });
    fireEvent.click(open);
    await rdp.findByText(/Official guide opened/);
    expect(run).toHaveBeenLastCalledWith("rdp", "install");
    expect(rdp.queryByText(/Installation started/)).toBeNull();

    run.mockResolvedValueOnce(result("rdp", "detect"));
    fireEvent.click(open);
    await waitFor(() => expect(busyGuard).toHaveBeenLastCalledWith(false));
    expect(rdp.queryByText(/Official guide opened|Installation started/)).toBeNull();
  });

  it("explains an installer failure beside the affected selection and clears it on recovery", async () => {
    const { run } = fixture();
    render(<ConnectionClientsView run={run} useBusyGuard={busyGuard} />);
    await screen.findByText("/usr/bin/serial");
    const telnet = within(screen.getByRole("region", { name: "TELNET" }));
    run.mockRejectedValueOnce({ code: "internal", message: "connectionClients.installFailed" });
    fireEvent.click(telnet.getByRole("button", { name: "Install client…" }));
    const alert = await telnet.findByRole("alert");
    expect(alert.textContent).toContain("Could not");
    expect(alert.textContent).not.toContain("connectionClients.installFailed");
    expect(telnet.getByText("/usr/bin/telnet")).toBeTruthy();
    fireEvent.click(telnet.getByRole("button", { name: "Choose and use executable" }));
    await telnet.findByText("/custom/telnet");
    expect(telnet.queryByRole("alert")).toBeNull();
  });

  it("finishes detection after the settings view becomes inactive and active again", async () => {
    const owner = fixture();
    let finish!: (result: ClientSettings) => void;
    const pending = new Promise<ClientSettings>((resolve) => {
      finish = resolve;
    });
    owner.run.mockReturnValueOnce(pending);
    const view = render(<ConnectionClientsView run={owner.run} useBusyGuard={busyGuard} />);
    await waitFor(() => expect(owner.run).toHaveBeenCalledTimes(1));
    view.rerender(<ConnectionClientsView run={owner.run} live={false} useBusyGuard={busyGuard} />);
    view.rerender(<ConnectionClientsView run={owner.run} live useBusyGuard={busyGuard} />);
    await act(async () =>
      finish({
        client: {
          name: "old",
          installed: false,
          selected: false,
          path: null,
          devices: [],
          rates: [],
        },
        source: "old",
        manual: true,
        started: false,
      }),
    );
    await waitFor(() => expect(owner.run).toHaveBeenCalledTimes(methods.length + 1));
    expect(screen.queryByText("old")).toBeNull();
    const telnet = within(screen.getByRole("region", { name: /TELNET/ }));
    expect(
      (telnet.getByRole("button", { name: "Choose and use executable" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    fireEvent.click(telnet.getByRole("button", { name: "Choose and use executable" }));
    await waitFor(() => expect(owner.run).toHaveBeenLastCalledWith("telnet", "choose"));
  });

  it("detects and displays every protocol path and install source", async () => {
    const owner = fixture();
    render(<ConnectionClientsView run={owner.run} useBusyGuard={busyGuard} />);
    await waitFor(() => expect(owner.run).toHaveBeenCalledTimes(methods.length));
    for (const method of methods) {
      expect(owner.run).toHaveBeenCalledWith(method, "detect");
      expect(screen.getByText("/usr/bin/" + method)).toBeTruthy();
    }
    expect(screen.getByText(/apt install telnet/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "SSH" })).toBeNull();
    expect(owner.run).not.toHaveBeenCalledWith("ssh", expect.anything());
    expect(busyGuard).toHaveBeenCalledWith(true);
  });

  it("saves a selected executable, restores automatic detection and starts explicit install", async () => {
    const owner = fixture();
    render(<ConnectionClientsView run={owner.run} useBusyGuard={busyGuard} />);
    const telnet = within(screen.getByRole("region", { name: /TELNET/ }));
    const choose = await telnet.findByRole("button", { name: "Choose and use executable" });
    fireEvent.click(choose);
    await waitFor(() => expect(owner.run).toHaveBeenCalledWith("telnet", "choose"));
    await waitFor(() => expect(screen.getByText("/custom/telnet")).toBeTruthy());

    fireEvent.click(telnet.getByRole("button", { name: "Use automatic detection" }));
    await waitFor(() => expect(owner.run).toHaveBeenCalledWith("telnet", "automatic"));
    fireEvent.click(telnet.getByRole("button", { name: "Install client…" }));
    await waitFor(() => expect(owner.run).toHaveBeenCalledWith("telnet", "install"));
    expect(await telnet.findByText(/Installation started/)).toBeTruthy();
  });
});
