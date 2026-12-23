import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    connectionRoute: vi.fn(),
    credentialStatus: vi.fn(),
    saveHostEditor: vi.fn(),
  },
}));
vi.mock("@/lib/api/desktopHosts", () => ({
  desktopHostProfile: vi.fn(async () => ({
    password: null,
    remembered: false,
    options: { domain: "", display: "window" },
  })),
}));
vi.mock("@/lib/api/ipc", () => ({ api: apiMock }));

import i18n from "@/i18n/i18n";
import { DialogHost } from "@/features/dialogs/DialogHost";
import type { Host } from "@/lib/api/types";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { useDialogs } from "@/store/ui/dialogs";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import { useWorkspace } from "@/store/workspace";

const host: Host = {
  id: "h1",
  name: "Web",
  host: "example.com",
  username: "user",
  port: 22,
  authMethod: "password",
  keyPath: null,
  groupId: null,
  favorite: false,
  color: null,
  tags: [],
  note: null,
  sortOrder: 0,
  lastUsedAt: null,
  createdAt: 0,
  updatedAt: 0,
};
const createHost = vi.fn();
const updateHost = vi.fn();

beforeEach(async () => {
  vi.resetAllMocks();
  await i18n.changeLanguage("en-US");
  apiMock.connectionRoute.mockReset().mockResolvedValue({ proxy: "", jumpHosts: [] });
  apiMock.credentialStatus.mockResolvedValue(true);
  apiMock.saveHostEditor.mockResolvedValue({ host, credentialError: null });
  createHost.mockResolvedValue(host);
  updateHost.mockResolvedValue(host);
  useHosts.setState({ groups: [], hosts: [host], createHost, updateHost });
  useWorkspace.setState({ renameHost: vi.fn(), openHost: vi.fn() });
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  useDialogs.setState({ dialog: { kind: "host", host } });
});

describe("host protocol changes", () => {
  const selectProtocol = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
  const save = () => screen.getByRole<HTMLButtonElement>("button", { name: "Save" });

  it.each(["SSH", "RDP"])(
    "protects an unread SSH route after selecting %s and retries without losing edits",
    async (protocol) => {
      const route = { proxy: "system", jumpHosts: ["bastion"] };
      apiMock.connectionRoute
        .mockRejectedValueOnce(new Error("Cannot read route"))
        .mockResolvedValueOnce(route);
      render(<DialogHost />);
      await screen.findByText("Cannot read route");
      const name = screen.getByLabelText<HTMLInputElement>("Name");
      fireEvent.change(name, { target: { value: "Renamed" } });
      selectProtocol(protocol);
      if (protocol !== "SSH") selectProtocol("SSH");

      fireEvent.submit(name.form!);
      expect(apiMock.saveHostEditor).not.toHaveBeenCalled();
      expect(save().disabled).toBe(true);
      expect(screen.getByRole("alert").textContent).toContain("Cannot read route");
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(save().disabled).toBe(false));
      expect(apiMock.connectionRoute).toHaveBeenNthCalledWith(2, host.id);
      expect(apiMock.credentialStatus).toHaveBeenCalledTimes(1);
      fireEvent.click(save());
      await waitFor(() =>
        expect(apiMock.saveHostEditor).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            id: host.id,
            input: expect.objectContaining({ name: "Renamed", protocol: "ssh" }),
            route,
          }),
        ),
      );
    },
  );

  it("keeps late SSH load errors out of the active RDP form and save request", async () => {
    apiMock.connectionRoute.mockRejectedValueOnce(new Error("Cannot read route"));
    apiMock.credentialStatus.mockRejectedValueOnce(new Error("Cannot read password status"));
    render(<DialogHost />);
    await act(async () => {
      selectProtocol("RDP");
    });
    expect(screen.queryByText("Cannot read route")).toBeNull();
    expect(screen.queryByText("Cannot read password status")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(i18n.t("host.removeSshSettings"));
    selectProtocol("SSH");
    expect(screen.getByText("Cannot read route")).toBeTruthy();
    expect(screen.getByText("Cannot read password status")).toBeTruthy();
    expect(save().disabled).toBe(true);
    selectProtocol("RDP");
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await waitFor(() =>
      expect(apiMock.saveHostEditor).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          id: host.id,
          input: expect.objectContaining({ protocol: "rdp", port: 3389 }),
          credential: { action: "keep" },
          route: { proxy: "", jumpHosts: [] },
        }),
      ),
    );
  });

  it("only waits for a saved SSH route when editing SSH and restores it on return", async () => {
    const route = { proxy: "direct", jumpHosts: ["bastion"] };
    let resolveRoute!: (value: typeof route) => void;
    apiMock.connectionRoute.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRoute = resolve;
      }),
    );
    render(<DialogHost />);
    expect(save().disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("Proxy & jump hosts");
    expect(screen.queryByText("Proxy & jump hosts", { selector: "summary" })).toBeNull();
    selectProtocol("VNC");
    expect(save().disabled).toBe(false);
    selectProtocol("SSH");
    expect(save().disabled).toBe(true);
    await act(async () => resolveRoute(route));
    expect(save().disabled).toBe(false);
    selectProtocol("Telnet");
    selectProtocol("SSH");
    fireEvent.click(save());
    await waitFor(() =>
      expect(apiMock.saveHostEditor).toHaveBeenCalledWith(expect.objectContaining({ route })),
    );
    expect(apiMock.connectionRoute).toHaveBeenCalledTimes(1);
  });

  it.each(["click", "keyboard"])(
    "lets a new host switch back to SSH with its own port via %s and no saved route",
    async (input) => {
      useDialogs.setState({ dialog: { kind: "host", host: null } });
      render(<DialogHost />);
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "New" } });
      fireEvent.change(screen.getByLabelText("Host"), { target: { value: "example.com" } });
      fireEvent.change(screen.getByLabelText("Port"), { target: { value: "2222" } });
      const ssh = screen.getByRole("radio", { name: "SSH" });
      ssh.focus();
      if (input === "keyboard") fireEvent.keyDown(ssh, { key: "ArrowRight" });
      else selectProtocol("RDP");
      const rdp = screen.getByRole("radio", { name: "RDP" });
      expect(rdp.getAttribute("aria-checked")).toBe("true");
      expect(screen.queryByRole("alert")).toBeNull();
      if (input === "keyboard") {
        expect(document.activeElement).toBe(rdp);
        fireEvent.keyDown(rdp, { key: "ArrowLeft" });
        expect(document.activeElement).toBe(ssh);
      } else selectProtocol("SSH");
      fireEvent.click(save());
      await waitFor(() =>
        expect(apiMock.saveHostEditor).toHaveBeenCalledWith(
          expect.objectContaining({
            id: null,
            input: expect.objectContaining({ protocol: "ssh", port: 2222 }),
            route: { proxy: "", jumpHosts: [] },
          }),
        ),
      );
      expect(apiMock.connectionRoute).not.toHaveBeenCalled();
    },
  );

  it.each(["click", "keyboard"])(
    "preserves edited SSH routes and custom ports across protocol changes via %s",
    async (input) => {
      const changeProtocol = (name: string, key: string) => {
        if (input === "keyboard") {
          const current = within(
            screen.getByRole("radiogroup", { name: i18n.t("host.protocol") }),
          ).getByRole("radio", { checked: true });
          current.focus();
          fireEvent.keyDown(current, { key });
          expect(document.activeElement).toBe(screen.getByRole("radio", { name }));
        } else selectProtocol(name);
        expect(screen.getByRole("radio", { name }).getAttribute("aria-checked")).toBe("true");
      };
      apiMock.connectionRoute.mockResolvedValueOnce({ proxy: "system", jumpHosts: ["bastion"] });
      render(<DialogHost />);
      await waitFor(() => expect(save().disabled).toBe(false));
      fireEvent.click(screen.getByText(/Proxy & jump hosts/, { selector: "summary" }));
      fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
      fireEvent.click(screen.getByRole("option", { name: "Direct connection" }));
      fireEvent.change(screen.getByLabelText("Port"), { target: { value: "2222" } });
      selectProtocol("SSH");
      expect(screen.getByLabelText<HTMLInputElement>("Port").value).toBe("2222");
      changeProtocol("RDP", "ArrowRight");
      fireEvent.change(screen.getByLabelText("Port"), { target: { value: "3390" } });
      changeProtocol("VNC", "ArrowDown");
      changeProtocol("RDP", "ArrowLeft");
      expect(screen.getByLabelText<HTMLInputElement>("Port").value).toBe("3390");
      changeProtocol("SSH", "ArrowUp");
      expect(screen.getByLabelText<HTMLInputElement>("Port").value).toBe("2222");
      fireEvent.click(save());
      await waitFor(() =>
        expect(apiMock.saveHostEditor).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            id: host.id,
            input: expect.objectContaining({ protocol: "ssh", port: 2222 }),
            route: { proxy: "direct", jumpHosts: ["bastion"] },
          }),
        ),
      );
      expect(apiMock.connectionRoute).toHaveBeenCalledTimes(1);
    },
  );
});

describe("host password editing", () => {
  it.each(["rdp", "vnc"] as const)(
    "saves a %s username and password through the private host editor",
    async (protocol) => {
      useDialogs.setState({
        dialog: { kind: "host", host: { ...host, protocol, port: 3389 } },
      });
      render(<DialogHost />);
      await waitFor(() =>
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(
          false,
        ),
      );
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "desktop-secret" } });
      expect(screen.queryByLabelText("Authentication")).toBeNull();
      fireEvent.change(screen.getByLabelText("User"), { target: { value: "remote-user" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(apiMock.saveHostEditor).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({ protocol, username: "remote-user", port: 3389 }),
            credential: { action: "save", password: "desktop-secret" },
          }),
        ),
      );
    },
  );

  it("keeps saved passwords hidden and preserves them when editing metadata", async () => {
    render(<DialogHost />);
    await screen.findByRole("button", { name: "Remove saved password" });
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Renamed" } });
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(useDialogs.getState().dialog.kind).toBe("none"));
    expect(apiMock.saveHostEditor).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "h1",
        input: expect.objectContaining({ name: "Renamed" }),
        credential: { action: "keep" },
      }),
    );
  });

  it("saves the exact password to the vault without putting it into host data", async () => {
    render(<DialogHost />);
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: " secret with spaces " },
    });
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(apiMock.saveHostEditor).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "h1",
          credential: { action: "save", password: " secret with spaces " },
        }),
      ),
    );
    expect(apiMock.saveHostEditor.mock.calls[0]![0].input).not.toHaveProperty("password");
  });

  it("stages password removal until Save and allows undo or cancel", async () => {
    render(<DialogHost />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove saved password" }));
    expect(apiMock.saveHostEditor).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(apiMock.saveHostEditor).not.toHaveBeenCalled();
    expect(updateHost).not.toHaveBeenCalled();
  });

  it("removes a saved password only when the draft is saved", async () => {
    render(<DialogHost />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove saved password" }));
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(apiMock.saveHostEditor).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: "h1", credential: { action: "forget" } }),
      ),
    );
  });

  it("retries vault failures without creating duplicate hosts or losing the password", async () => {
    useDialogs.setState({ dialog: { kind: "host", host: null } });
    apiMock.saveHostEditor.mockResolvedValueOnce({
      host,
      credentialError: new Error("Vault unavailable"),
    });
    render(<DialogHost />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Web" } });
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/Host details were saved.*Vault unavailable/);
    expect(useDialogs.getState().dialog.kind).toBe("host");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("secret");
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(useDialogs.getState().dialog.kind).toBe("none"));
    expect(apiMock.saveHostEditor).toHaveBeenCalledTimes(2);
    expect(apiMock.saveHostEditor.mock.calls[0]![0].id).toBeNull();
    expect(apiMock.saveHostEditor.mock.calls[1]![0].id).toBe("h1");
    expect(useHosts.getState().hosts.filter((item) => item.id === "h1")).toHaveLength(1);
  });

  it("does not offer a password field for key authentication", async () => {
    useDialogs.setState({
      dialog: { kind: "host", host: { ...host, authMethod: "key", keyPath: "/key" } },
    });
    render(<DialogHost />);
    expect(screen.queryByLabelText("Password")).toBeNull();
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(useDialogs.getState().dialog.kind).toBe("none"));
    expect(apiMock.saveHostEditor).toHaveBeenCalledWith(
      expect.objectContaining({ credential: { action: "keep" } }),
    );
  });

  it("renders pasted private key content with the shared code editor style", async () => {
    useDialogs.setState({
      dialog: { kind: "host", host: { ...host, authMethod: "key", keyPath: null } },
    });
    render(<DialogHost />);
    fireEvent.click(screen.getByRole("radio", { name: "Paste key" }));
    const key = await screen.findByLabelText("Paste the key");
    expect(key.classList.contains("td-code-editor")).toBe(true);
  });

  it("keeps an unsaved draft and reports the original error when field persistence fails", async () => {
    useDialogs.setState({ dialog: { kind: "host", host: null } });
    apiMock.saveHostEditor.mockRejectedValueOnce(new Error("Route no longer exists"));
    render(<DialogHost />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Draft" } });
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Route no longer exists");
    expect(screen.queryByText(/Host details were saved/)).toBeNull();
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("secret");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(useDialogs.getState().dialog.kind).toBe("none"));
    expect(apiMock.saveHostEditor.mock.calls[1]![0].id).toBeNull();
  });
});
