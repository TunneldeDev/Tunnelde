import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionMethodsDialog } from "@/features/connect/methods/ConnectionMethodsDialog";
import { WelcomePage } from "@/features/welcome/WelcomePage";
import i18n from "@/i18n/i18n";
import type { ConnectionClient } from "@/lib/api/connections/clients";
import * as ipc from "@/lib/api/diagnosticInvoke";
import type { Host } from "@/lib/api/types";
import { runWorkbenchCommand } from "@/lib/keyboard/actions";
import { shortcutCommands } from "@/lib/keyboard/registry";
import { useHosts } from "@/store/hosts/hosts";
import { useDialogs } from "@/store/ui/dialogs";
import { useWorkspace } from "@/store/workspace";
import { useToasts } from "@/store/ui/toasts";

const client: ConnectionClient = {
  name: "PuTTY",
  installed: true,
  selected: false,
  path: "/usr/bin/putty",
  rates: [9600, 115200],
  devices: ["COM7"],
};
const host: Host = {
  id: "saved",
  name: "Lab",
  host: "lab.example",
  username: "user",
  port: 22,
  authMethod: "agent",
  groupId: null,
  keyPath: null,
  favorite: false,
  color: null,
  tags: [],
  note: null,
  sortOrder: 0,
  lastUsedAt: null,
  createdAt: 0,
  updatedAt: 0,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const invoke = () => vi.mocked(ipc.diagnosticInvoke);
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const radio = (name: string) => screen.getByRole("radio", { name });
const input = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name });
const select = (name: string, label: string | RegExp) => {
  fireEvent.click(button(name));
  fireEvent.click(screen.getByRole("option", { name: label }));
};
const close = vi.fn();
const open = () => render(<ConnectionMethodsDialog onClose={close} />);
const choose = async (name: string) => {
  fireEvent.click(radio(name));
  if (name === "VNC") {
    fireEvent.click(screen.getByRole("switch", { name: "Use an external VNC client for this connection" }));
  }
  await screen.findByText(/handles sign-in/);
};

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  useHosts.setState({ hosts: [host] });
  useDialogs.getState().close();
  useToasts.setState({ items: [] });
  vi.spyOn(ipc, "diagnosticInvoke").mockImplementation(async (command) =>
    command === "connection_client" ? client : undefined,
  );
});

describe("connection methods", () => {
  it("opens from Welcome and the command palette without replacing New host", () => {
    render(<WelcomePage />);
    fireEvent.click(button("Connection methods"));
    expect(useDialogs.getState().dialog.kind).toBe("connectionMethods");
    fireEvent.click(button("New host"));
    expect(useDialogs.getState().dialog.kind).toBe("host");
    expect(shortcutCommands().find((cmd) => cmd.id === "connection.methods")?.label).toBe(
      "connectionMethods.title",
    );
    expect(runWorkbenchCommand("connection.methods")).toBe(true);
    expect(useDialogs.getState().dialog.kind).toBe("connectionMethods");
  });

  it("starts an external SSH client only after an explicit opt-in", async () => {
    open();
    fireEvent.click(
      screen.getByRole("switch", { name: "Use an external SSH client for this connection" }),
    );
    await screen.findByText(/handles sign-in/);
    expect(invoke()).toHaveBeenCalledWith("connection_client", { method: "ssh" });
    fireEvent.change(input("Host"), { target: { value: "lab.example" } });
    fireEvent.click(button("Open client"));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(invoke()).toHaveBeenLastCalledWith("connection_launch", {
      request: { method: "ssh", host: "lab.example", port: 22 },
    });
  });

  it("keeps SSH creation and reviewed terminal connection in their existing dialogs", () => {
    open();
    expect(screen.getByRole("radiogroup", { name: "Connection methods" })).toBeTruthy();
    expect(document.activeElement).toBe(radio("SSH"));
    fireEvent.click(button("New host"));
    expect(useDialogs.getState().dialog).toMatchObject({ kind: "host", host: null });
    select("SSH host", /Lab/);
    fireEvent.click(button("Connect"));
    expect(useDialogs.getState().dialog).toMatchObject({
      kind: "connect",
      host,
      after: "terminal",
      intent: "connect",
    });
    expect(invoke()).not.toHaveBeenCalled();
  });

  it("wraps focus, ignores stale discovery and keeps the TELNET warning visible", async () => {
    const first = deferred<ConnectionClient>();
    invoke().mockReturnValueOnce(first.promise);
    open();
    fireEvent.keyDown(radio("SSH"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(radio("Serial port"));
    expect(radio("Serial port").getAttribute("aria-checked")).toBe("true");
    await choose("TELNET");
    await act(async () => first.resolve({ ...client, installed: false }));
    expect(screen.getByRole("alert").textContent).toContain("plain text");
    expect(button("Open client").disabled).toBe(false);
    expect(input("Port").value).toBe("23");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
    expect(invoke()).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["VNC", "5900"],
    ["TELNET", "23"],
  ])("launches only a typed %s endpoint", async (name, port) => {
    open();
    await choose(name);
    expect(invoke()).toHaveBeenCalledWith("connection_client", { method: name.toLowerCase() });
    expect(input("Port").value).toBe(port);
    fireEvent.change(input("Host"), { target: { value: "2001:db8::2" } });
    fireEvent.click(button("Open client"));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(invoke()).toHaveBeenLastCalledWith("connection_launch", {
      request: { method: name.toLowerCase(), host: "2001:db8::2", port: Number(port) },
    });
    expect(useToasts.getState().items[0]?.message).toContain("Launch requested");
  });

  it("opens an embedded RDP tab from connection methods without client discovery", async () => {
    const desktop = vi.spyOn(useWorkspace.getState(), "openRemoteDesktop");
    open();
    fireEvent.click(radio("RDP"));
    fireEvent.change(input("Host"), { target: { value: "rdp.test" } });
    fireEvent.click(button("Open desktop"));
    expect(desktop).toHaveBeenCalledWith({ host: "rdp.test", port: 3389 });
    expect(invoke()).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it("opens VNC in an embedded desktop without requiring an external client", () => {
    const desktop = vi.spyOn(useWorkspace.getState(), "openVncDesktop").mockImplementation(() => undefined);
    open();
    fireEvent.click(radio("VNC"));
    fireEvent.change(input("Host"), { target: { value: " desktop.example " } });
    fireEvent.click(button("Connect"));
    expect(desktop).toHaveBeenCalledWith({ host: "desktop.example", port: 5900 });
    expect(invoke()).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps external RDP launch available as an explicit option", async () => {
    open();
    fireEvent.click(radio("RDP"));
    fireEvent.click(
      screen.getByRole("switch", { name: "Use an external RDP client for this connection" }),
    );
    await screen.findByText(/handles sign-in/);
    expect(invoke()).toHaveBeenCalledWith("connection_client", { method: "rdp" });
    fireEvent.change(input("Host"), { target: { value: "rdp.test" } });
    fireEvent.click(button("Open client"));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(invoke()).toHaveBeenLastCalledWith("connection_launch", {
      request: { method: "rdp", host: "rdp.test", port: 3389 },
    });
  });

  it("associates errors with invalid fields and keeps per-protocol ports", () => {
    open();
    fireEvent.click(radio("VNC"));
    fireEvent.change(input("Host"), { target: { value: "user:password@host" } });
    fireEvent.click(button("Connect"));
    expect(document.activeElement).toBe(input("Host"));
    expect(input("Host").getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    fireEvent.change(input("Host"), { target: { value: "localhost" } });
    fireEvent.change(input("Port"), { target: { value: "5900.1" } });
    fireEvent.click(button("Connect"));
    expect(document.activeElement).toBe(input("Port"));
    expect(input("Port").getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(input("Port"), { target: { value: "5908" } });
    fireEvent.click(radio("RDP"));
    expect(input("Port").value).toBe("3389");
    fireEvent.click(radio("VNC"));
    expect(input("Port").value).toBe("5908");
    expect(invoke()).not.toHaveBeenCalled();
  });

  it("requires a detected port, handles unplug and clears the stale choice on refresh", async () => {
    open();
    await choose("Serial port");
    expect(button("Open client").disabled).toBe(true);
    select("Serial port", "COM7");
    select("Baud rate (8N1)", "9600");
    invoke().mockRejectedValueOnce({
      code: "validation",
      message: "connectionMethods.deviceChanged",
    });
    fireEvent.click(button("Open client"));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      expect.stringContaining("baud rate"),
    );
    expect(invoke()).toHaveBeenLastCalledWith("connection_launch", {
      request: { method: "serial", device: "COM7", baud: 9600 },
    });
    invoke().mockResolvedValueOnce({ ...client, devices: [] });
    fireEvent.click(button("Refresh"));
    await screen.findByText(/No serial ports/);
    expect(button("Open client").disabled).toBe(true);
    expect(button("Serial port").textContent).not.toContain("COM7");
    expect(close).not.toHaveBeenCalled();
  });

  it("recovers from a failed scan and a missing installation without losing the draft", async () => {
    invoke()
      .mockRejectedValueOnce({ code: "internal", message: "connectionMethods.failed" })
      .mockResolvedValueOnce({ ...client, installed: false });
    open();
    fireEvent.click(radio("VNC"));
    fireEvent.click(screen.getByRole("switch", { name: "Use an external VNC client for this connection" }));
    await screen.findByRole("alert");
    fireEvent.change(input("Host"), { target: { value: "example.com" } });
    fireEvent.click(button("Refresh"));
    await screen.findByText(/Client not found/);
    expect(button("Open client").disabled).toBe(true);
    fireEvent.click(button("Refresh"));
    await waitFor(() => expect(button("Open client").disabled).toBe(false));
    expect(input("Host").value).toBe("example.com");
  });

  it("blocks repeated submissions and late dismissal after replacement", async () => {
    const mounted = open();
    await choose("VNC");
    const launch = deferred<void>();
    invoke().mockReturnValueOnce(launch.promise);
    fireEvent.change(input("Host"), { target: { value: "desk.example" } });
    fireEvent.click(button("Open client"));
    expect(button("Opening…").disabled).toBe(true);
    fireEvent.submit(input("Host").form!);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(invoke()).toHaveBeenCalledTimes(2);
    mounted.unmount();
    await act(async () => launch.resolve());
    expect(close).not.toHaveBeenCalled();
    expect(useToasts.getState().items).toHaveLength(0);
  });
});
