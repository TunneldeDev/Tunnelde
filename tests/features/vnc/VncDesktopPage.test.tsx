import { notifyError } from "@/lib/api/errors";
vi.mock("@/lib/api/errors", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  notifyError: vi.fn(),
}));
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { VncDesktopPage } from "@/features/vnc/VncDesktopPage";
import { useSecurity, type SecurityStatus } from "@/features/security/api";
import { viewIsBusy } from "@/lib/session/workspace/viewState";
import { desktopHostProfile } from "@/lib/api/desktopHosts";
import { useHosts } from "@/store/hosts/hosts";
import type { Host } from "@/lib/api/types";
vi.mock("@/lib/api/desktopHosts", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/lib/api/desktopHosts")),
  desktopHostProfile: vi.fn(),
}));
const hostApi = vi.hoisted(() => ({ markHostUsed: vi.fn() }));
vi.mock("@/lib/api/ipc", () => ({ api: hostApi }));

const mocks = vi.hoisted(() => ({ create: vi.fn(), open: vi.fn(), close: vi.fn() }));
vi.mock("@novnc/novnc", () => ({
  default: class {
    constructor(...args: unknown[]) {
      return mocks.create(...args);
    }
  },
}));
vi.mock("@/features/vnc/VncSocket", () => ({
  VncSocket: class {
    open = mocks.open;
    close = mocks.close;
  },
}));

class Client extends EventTarget {
  viewOnly = false;
  scaleViewport = false;
  resizeSession = false;
  disconnect = vi.fn();
  blur = vi.fn();
  focus = vi.fn();
  sendCredentials = vi.fn();
  approveServer = vi.fn();
}
const props = {
  sessionId: "d6fffa48-41c7-4fba-ab48-b34f9f094962",
  target: { host: "desktop.example", port: 5901 },
  active: true,
  visible: true,
};
let client: Client;
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  useSecurity.setState({ status: null });
  useHosts.setState({ hosts: [] });
  hostApi.markHostUsed.mockReset().mockResolvedValue(undefined);
  client = new Client();
  mocks.create.mockReturnValue(client);
  mocks.open.mockResolvedValue(undefined);
  vi.mocked(desktopHostProfile).mockResolvedValue({
    password: "vault-secret",
    options: { domain: "", display: "window", fit: false },
  });
});
const connect = () => fireEvent.click(screen.getByRole("button", { name: "Connect" }));
afterEach(() => vi.unstubAllGlobals());

const savedVncHost = (target: typeof props.target & { hostId: string; username: string }): Host =>
  ({
    id: target.hostId,
    protocol: "vnc",
    host: target.host,
    port: target.port,
    username: target.username,
  }) as Host;

describe("VNC desktop lifecycle", () => {
  it("marks one successful saved client despite repeated connect events", async () => {
    const target = { ...props.target, hostId: "saved-vnc", username: "alex" };
    useHosts.setState({ hosts: [savedVncHost(target)] });
    render(<VncDesktopPage {...props} target={target} />);
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    act(() => {
      client.dispatchEvent(new Event("connect"));
      client.dispatchEvent(new Event("connect"));
    });
    await waitFor(() => expect(hostApi.markHostUsed).toHaveBeenCalledOnce());
    expect(hostApi.markHostUsed).toHaveBeenCalledWith(target.hostId);
  });

  it.each([{ host: "different.example" }, { port: 5902 }, { username: "different-user" }])(
    "does not save or mark a saved client after a stored target edit %j",
    async (edit) => {
      const target = { ...props.target, hostId: "saved-vnc", username: "alex" };
      useHosts.setState({ hosts: [savedVncHost(target)] });
      render(<VncDesktopPage {...props} target={target} />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalled());
      act(() => useHosts.setState({ hosts: [savedVncHost({ ...target, ...edit })] }));
      act(() => client.dispatchEvent(new Event("connect")));
      expect(desktopHostProfile).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: "saveCredential" }),
      );
      expect(hostApi.markHostUsed).not.toHaveBeenCalled();
    },
  );

  it.each(["alex", "another-login"])(
    "uses the final submitted identity across repeated challenges ending with %s",
    async (finalUsername) => {
      const target = { ...props.target, hostId: "saved-vnc", username: "alex" };
      useHosts.setState({ hosts: [savedVncHost(target)] });
      render(<VncDesktopPage {...props} target={target} />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalled());
      const challenge = () =>
        client.dispatchEvent(
          new CustomEvent("credentialsrequired", { detail: { types: ["username", "password"] } }),
        );
      for (const [step, username] of ["another-login", finalUsername].entries()) {
        act(challenge);
        fireEvent.change(screen.getByLabelText(i18n.t("vnc.username")), {
          target: { value: username },
        });
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false),
        );
        fireEvent.change(screen.getByLabelText("Password (if required)"), {
          target: { value: "latest-fixture-password" },
        });
        if (step === 1)
          client.sendCredentials.mockImplementationOnce(() =>
            client.dispatchEvent(new Event("connect")),
          );
        connect();
      }
      expect(client.sendCredentials).toHaveBeenLastCalledWith({
        username: finalUsername,
        password: "latest-fixture-password",
        target: "",
      });
      if (finalUsername === "alex") {
        expect(desktopHostProfile).toHaveBeenLastCalledWith({
          action: "saveCredential",
          target: { ...target, protocol: "vnc" },
          password: "latest-fixture-password",
          domain: "",
        });
        expect(hostApi.markHostUsed).toHaveBeenCalledWith(target.hostId);
      } else {
        expect(desktopHostProfile).not.toHaveBeenCalledWith(
          expect.objectContaining({ action: "saveCredential" }),
        );
        expect(hostApi.markHostUsed).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    { username: "another-login", realm: "" },
    { username: "", realm: "" },
    { username: "alex", realm: "another-target" },
  ])(
    "does not save or mark a challenge authenticated with a different identity %j",
    async (identity) => {
      const target = { ...props.target, hostId: "saved-vnc", username: "alex" };
      useHosts.setState({ hosts: [savedVncHost(target)] });
      render(<VncDesktopPage {...props} target={target} />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalled());
      act(() =>
        client.dispatchEvent(
          new CustomEvent("credentialsrequired", {
            detail: {
              types: identity.realm ? ["username", "password", "target"] : ["username", "password"],
            },
          }),
        ),
      );
      fireEvent.change(screen.getByLabelText(i18n.t("vnc.username")), {
        target: { value: identity.username },
      });
      if (identity.realm)
        fireEvent.change(screen.getByLabelText(i18n.t("vnc.target")), {
          target: { value: identity.realm },
        });
      fireEvent.change(screen.getByLabelText("Password (if required)"), {
        target: { value: "challenge-fixture-password" },
      });
      connect();
      expect(client.sendCredentials).toHaveBeenCalledWith({
        username: identity.username,
        password: "challenge-fixture-password",
        target: identity.realm,
      });
      act(() => client.dispatchEvent(new Event("connect")));
      expect(desktopHostProfile).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: "saveCredential" }),
      );
      expect(hostApi.markHostUsed).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Fit to view" }));
      expect(client.scaleViewport).toBe(true);
      expect(desktopHostProfile).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: "saveCredential" }),
      );
    },
  );

  it.each([true, false])(
    "keeps the submitted saved identity and current remember preference %s",
    async (remember) => {
      const target = { ...props.target, hostId: "saved-vnc", username: "alex" };
      useHosts.setState({ hosts: [savedVncHost(target)] });
      render(<VncDesktopPage {...props} target={target} />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalled());
      const challenge = () =>
        client.dispatchEvent(
          new CustomEvent("credentialsrequired", { detail: { types: ["username", "password"] } }),
        );
      act(challenge);
      if (!remember)
        fireEvent.click(screen.getByRole("switch", { name: i18n.t("connect.remember") }));
      fireEvent.change(screen.getByLabelText("Password (if required)"), {
        target: { value: "same-user-fixture-password" },
      });
      // A synchronous second challenge must retain the submitted identity.
      client.sendCredentials.mockImplementationOnce(challenge);
      connect();
      expect(client.sendCredentials).toHaveBeenCalledWith({
        username: "alex",
        password: "same-user-fixture-password",
        target: "",
      });
      fireEvent.change(screen.getByLabelText(i18n.t("vnc.username")), {
        target: { value: "unsubmitted-draft" },
      });
      act(() => client.dispatchEvent(new Event("connect")));
      if (remember)
        expect(desktopHostProfile).toHaveBeenLastCalledWith({
          action: "saveCredential",
          target: { ...target, protocol: "vnc" },
          password: "same-user-fixture-password",
          domain: "",
        });
      else
        expect(desktopHostProfile).not.toHaveBeenCalledWith(
          expect.objectContaining({ action: "saveCredential" }),
        );
      expect(hostApi.markHostUsed).toHaveBeenCalledOnce();
      expect(hostApi.markHostUsed).toHaveBeenCalledWith(target.hostId);
    },
  );

  it("uses the saved password without rewriting it and persists fit only on explicit request", async () => {
    const target = { ...props.target, hostId: "saved", username: "alex" };
    useHosts.setState({ hosts: [savedVncHost(target)] });
    render(<VncDesktopPage {...props} target={target} />);
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create).toHaveBeenLastCalledWith(expect.any(HTMLElement), expect.any(Object), {
      shared: true,
      credentials: { username: "alex", password: "vault-secret" },
    });
    expect(client.scaleViewport).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Fit to view" }));
    act(() => client.dispatchEvent(new Event("connect")));
    expect(desktopHostProfile).toHaveBeenCalledTimes(1);
    vi.mocked(desktopHostProfile).mockResolvedValueOnce({
      password: null,
      options: { domain: "", display: "window", fit: true },
    });
    expect(client.scaleViewport).toBe(true);
    expect(desktopHostProfile).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "saveDefaults" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save as host defaults" }));
    expect(desktopHostProfile).toHaveBeenLastCalledWith({
      action: "saveDefaults",
      target: { ...target, protocol: "vnc" },
      previous: expect.objectContaining({ fit: false }),
      options: expect.objectContaining({ fit: true }),
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save as host defaults" })).toBeNull(),
    );
  });

  it("does not offer to persist a temporary desktop's viewport", () => {
    render(<VncDesktopPage {...props} />);
    connect();
    act(() => client.dispatchEvent(new Event("connect")));
    fireEvent.click(screen.getByRole("button", { name: "Fit to view" }));
    expect(screen.queryByRole("button", { name: "Save as host defaults" })).toBeNull();
    expect(desktopHostProfile).not.toHaveBeenCalled();
  });

  it("ignores saved credentials returned after the destination was edited", async () => {
    let finish!: (value: Awaited<ReturnType<typeof desktopHostProfile>>) => void;
    vi.mocked(desktopHostProfile).mockReturnValueOnce(
      new Promise((r) => {
        finish = r;
      }),
    );
    render(<VncDesktopPage {...props} target={{ ...props.target, hostId: "saved" }} />);
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "other.test" } });
    await act(async () =>
      finish({ password: "wrong-target", options: { domain: "", display: "window" } }),
    );
    expect(screen.getByLabelText("Password (if required)")).toHaveProperty("value", "");
    expect(mocks.create).not.toHaveBeenCalled();
    connect();
    expect(mocks.create).toHaveBeenCalled();
  });
  it("clears submitted passwords and cleans up the client on unmount", () => {
    const mounted = render(<VncDesktopPage {...props} />);
    fireEvent.change(screen.getByLabelText("Password (if required)"), {
      target: { value: "temporary" },
    });
    connect();
    expect(mocks.create).toHaveBeenCalledWith(expect.any(HTMLElement), expect.any(Object), {
      shared: true,
      credentials: { password: "temporary" },
    });
    expect(mocks.open).toHaveBeenCalledWith(props.target);
    act(() =>
      client.dispatchEvent(
        new CustomEvent("credentialsrequired", { detail: { types: ["password"] } }),
      ),
    );
    expect((screen.getByLabelText("Password (if required)") as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("Password (if required)"), {
      target: { value: "retry" },
    });
    connect();
    expect(client.sendCredentials).toHaveBeenCalledWith({
      username: "",
      password: "retry",
      target: "",
    });
    mounted.unmount();
    expect(client.disconnect).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps a hidden connection and disables its input without reconnecting", () => {
    const mounted = render(<VncDesktopPage {...props} />);
    connect();
    act(() => client.dispatchEvent(new Event("connect")));
    mounted.rerender(<VncDesktopPage {...props} active={false} visible={false} />);
    expect(client.viewOnly).toBe(true);
    expect(client.blur).toHaveBeenCalled();
    expect(client.disconnect).not.toHaveBeenCalled();
    mounted.rerender(<VncDesktopPage {...props} />);
    expect(client.viewOnly).toBe(false);
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("recovers from a synchronous renderer failure", () => {
    mocks.create.mockImplementationOnce(() => {
      throw new Error("unsupported renderer");
    });
    render(<VncDesktopPage {...props} />);
    connect();
    expect(vi.mocked(notifyError)).toHaveBeenCalledWith(new Error("vnc.connectionFailed"), {
      domain: "vnc",
      operation: "connect",
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.close).toHaveBeenCalledOnce();
    connect();
    expect(mocks.open).toHaveBeenCalledOnce();
  });

  it("requires explicit server approval and removes pending verification on lock", async () => {
    const digest = vi.fn().mockResolvedValue(new Uint8Array(32).fill(7).buffer);
    vi.stubGlobal("crypto", { subtle: { digest } });
    render(<VncDesktopPage {...props} />);
    connect();
    const verify = () =>
      client.dispatchEvent(
        new CustomEvent("serververification", {
          detail: { publickey: new Uint8Array([1, 2, 3]) },
        }),
      );
    await act(async () => {
      verify();
    });
    expect(screen.getByText(new Array(32).fill("07").join(":"))).toBeTruthy();
    expect(client.approveServer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Trust for this connection" }));
    expect(client.approveServer).toHaveBeenCalledOnce();
    let resolve!: (value: ArrayBuffer) => void;
    digest.mockReturnValueOnce(
      new Promise<ArrayBuffer>((done) => {
        resolve = done;
      }),
    );
    act(() => {
      verify();
    });
    act(() => useSecurity.setState({ status: { locked: true, generation: 2 } as SecurityStatus }));
    await act(async () => {
      resolve(new Uint8Array(32).buffer);
    });
    expect(screen.queryByRole("button", { name: "Trust for this connection" })).toBeNull();
    expect(client.approveServer).toHaveBeenCalledOnce();
  });

  it("clears password drafts on lock even when the workspace stays mounted", () => {
    render(<VncDesktopPage {...props} />);
    fireEvent.change(screen.getByLabelText("Password (if required)"), {
      target: { value: "draft" },
    });
    expect(viewIsBusy()).toBe(true);
    act(() => useSecurity.setState({ status: { locked: true, generation: 2 } as SecurityStatus }));
    expect((screen.getByLabelText("Password (if required)") as HTMLInputElement).value).toBe("");
    expect(viewIsBusy()).toBe(false);
    connect();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("retires a pending client on lock and ignores late callbacks after unlock", () => {
    const mounted = render(<VncDesktopPage {...props} />);
    connect();
    const previous = client;
    act(() => {
      useSecurity.setState({ status: { locked: true, generation: 2 } as SecurityStatus });
      useSecurity.setState({ status: { locked: false, generation: 3 } as SecurityStatus });
    });
    expect(previous.disconnect).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
    client = new Client();
    mocks.create.mockReturnValue(client);
    connect();
    act(() => {
      previous.dispatchEvent(new Event("connect"));
      previous.dispatchEvent(
        new CustomEvent("credentialsrequired", { detail: { types: ["password"] } }),
      );
      previous.dispatchEvent(new CustomEvent("disconnect", { detail: { clean: false } }));
    });
    expect(screen.getByRole("status").textContent).toBe(i18n.t("vnc.connecting"));
    act(() => client.dispatchEvent(new Event("connect")));
    expect(screen.getByRole("status").textContent).toBe(i18n.t("vnc.connected"));
    mounted.unmount();
    expect(client.disconnect).toHaveBeenCalledOnce();
  });

  it("clears drafts when status refresh skips an intermediate lock", () => {
    useSecurity.setState({ status: { locked: false, generation: 1 } as SecurityStatus });
    render(<VncDesktopPage {...props} />);
    fireEvent.change(screen.getByLabelText("Password (if required)"), {
      target: { value: "draft" },
    });
    act(() => useSecurity.setState({ status: { locked: false, generation: 3 } as SecurityStatus }));
    expect((screen.getByLabelText("Password (if required)") as HTMLInputElement).value).toBe("");
  });

  it("retains a repeated synchronous credential challenge and recovers from failure", () => {
    render(<VncDesktopPage {...props} />);
    connect();
    const challenge = () =>
      client.dispatchEvent(
        new CustomEvent("credentialsrequired", {
          detail: { types: ["password"] },
        }),
      );
    act(challenge);
    client.sendCredentials.mockImplementationOnce(challenge);
    fireEvent.change(screen.getByLabelText("Password (if required)"), {
      target: { value: "retry" },
    });
    connect();
    expect((screen.getByLabelText("Password (if required)") as HTMLInputElement).value).toBe("");
    act(() => client.dispatchEvent(new CustomEvent("disconnect", { detail: { clean: false } })));
    expect(vi.mocked(notifyError)).toHaveBeenCalledWith(new Error("vnc.connectionFailed"), {
      domain: "vnc",
      operation: "connect",
    });
    expect(screen.queryByRole("alert")).toBeNull();
    connect();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.open).toHaveBeenCalledTimes(2);
  });
});
