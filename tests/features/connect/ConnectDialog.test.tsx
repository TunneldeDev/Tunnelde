import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { beforeEach, expect, it, vi } from "vitest";

const { apiMock, invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  apiMock: {
    connectionRoute: vi.fn(),
    saveConnectionRoute: vi.fn(),
    sshProbe: vi.fn(),
    sshTestConnection: vi.fn(),
    sshCancelTest: vi.fn(),
    sshTrust: vi.fn(),
    credentialStatus: vi.fn(),
    credentialSave: vi.fn(),
    credentialForget: vi.fn(),
    sshInstallKey: vi.fn(),
    hostsSnapshot: vi.fn(),
  },
}));

vi.mock("@/lib/api/ipc", () => ({ api: apiMock }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import "@/i18n/i18n";

import { ConnectDialog } from "@/features/connect/ConnectDialog";

import type { Host } from "@/lib/api/types";

import { useDialogs } from "@/store/ui/dialogs";

import { useHosts } from "@/store/hosts/hosts";

import { useSsh } from "@/store/session/ssh";

const connect = vi.fn();

const host: Host = {
  id: "host-1",
  groupId: null,
  name: "web-01",
  host: "10.0.0.5",
  port: 22,
  username: "root",
  authMethod: "password",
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

it("uses pinned native key verification without probing, trusting or testing an unbound destination", async () => {
  const verification = {
    probe: vi
      .fn()
      .mockResolvedValue({ hostId: host.id, fingerprint: "SHA256:pinned", status: "unknown" }),
    trust: vi
      .fn()
      .mockResolvedValue({ hostId: host.id, fingerprint: "SHA256:pinned", status: "known" }),
  };
  render(
    <ConnectDialog
      host={host}
      after="background"
      verification={verification}
      connectSession={vi.fn()}
      onClose={() => {}}
    />,
  );
  await screen.findByText("SHA256:pinned");
  fireEvent.click(screen.getByRole("button", { name: "Trust and continue" }));
  await waitFor(() =>
    expect(verification.trust).toHaveBeenCalledWith("SHA256:pinned", {}, host.id),
  );
  expect(apiMock.sshProbe).not.toHaveBeenCalled();
  expect(apiMock.sshTrust).not.toHaveBeenCalled();
  expect(invokeMock).not.toHaveBeenCalled();
  expect(screen.queryByText("Connection quality")).toBeNull();
  expect(screen.queryByRole("switch", { name: /remember/i })).toBeNull();
  expect(screen.queryByRole("button", { name: "Set up key login" })).toBeNull();
});

it("uses an exclusive requester and reports acceptance errors without leaving the dialog busy", async () => {
  const request = vi.fn().mockResolvedValue({ id: "exclusive", hostId: host.id });
  const accepted = vi.fn().mockRejectedValueOnce(Error("provider revoked"));
  const close = vi.fn();
  render(
    <ConnectDialog
      host={host}
      after="background"
      purpose="forwarding"
      connectSession={request}
      onConnected={accepted}
      onClose={close}
    />,
  );
  fireEvent.change(await screen.findByLabelText("Password"), { target: { value: "test-only" } });
  await waitFor(() =>
    expect((screen.getByRole("button", { name: /^Connect$/ }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }));
  await screen.findByText("provider revoked");
  expect(connect).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({ background: true, purpose: "forwarding" }),
    expect.objectContaining({ hostId: host.id, revision: expect.any(String) }),
  );
  accepted.mockResolvedValueOnce(undefined);
  fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
});

beforeEach(() => {
  // Native wire fixtures retain the existing dialog scenarios while the real
  // review adapter and its revision propagation execute unchanged.
  invokeMock.mockReset().mockImplementation(async (command, args) => {
    const { review, credentials } = args;
    switch (command) {
      case "connection_review_prepare": {
        const route = await apiMock.connectionRoute(args.displayed.id);
        return {
          review: { hostId: args.displayed.id, revision: "native-review" },
          jumpHosts: route.jumpHosts.map((id: string) =>
            useHosts.getState().hosts.find((host) => host.id === id),
          ),
        };
      }
      case "connection_review_probe":
        return apiMock.sshProbe(
          review.hostId,
          Object.keys(credentials).length ? credentials : undefined,
        );
      case "connection_review_trust":
        return {
          info: await apiMock.sshTrust(
            review.hostId,
            args.fingerprint,
            credentials,
            args.expectedHostId,
          ),
          review: { ...review, revision: review.revision + ":approved" },
        };
      case "connection_review_test":
        return apiMock.sshTestConnection(args.id, review.hostId, credentials);
      case "connection_review_install_key":
        return apiMock.sshInstallKey(review.hostId, args.password, credentials);
      case "connection_review_credential":
        return args.password === null
          ? apiMock.credentialForget(args.hostId)
          : apiMock.credentialSave(args.hostId, args.password);
      default:
        throw new Error(`Unmocked command: ${command}`);
    }
  });
  connect.mockReset().mockResolvedValue(null);
  useSsh.setState({ connect });
  apiMock.sshTrust.mockReset().mockResolvedValue({
    fingerprint: "SHA256:abc",
    algorithm: "ssh-ed25519",
    status: "known",
    knownFingerprint: "SHA256:abc",
  });
  apiMock.sshProbe.mockReset().mockResolvedValue({
    fingerprint: "SHA256:abc",
    algorithm: "ssh-ed25519",
    status: "known",
    knownFingerprint: "SHA256:abc",
  });
  apiMock.connectionRoute.mockReset().mockResolvedValue({ proxy: "", jumpHosts: [] });
  apiMock.sshTestConnection.mockReset();
  apiMock.sshCancelTest.mockReset().mockResolvedValue(undefined);
  apiMock.saveConnectionRoute.mockReset().mockResolvedValue(undefined);
  apiMock.credentialStatus.mockReset().mockResolvedValue(false);
  apiMock.credentialSave.mockReset().mockResolvedValue(undefined);
  apiMock.sshInstallKey.mockReset().mockResolvedValue({
    publicKey: "ssh-ed25519 AAAA tunnelde",
    keyPath: "C:\\data\\keys\\tunnelde_ed25519",
  });
  apiMock.hostsSnapshot
    .mockReset()
    .mockResolvedValue({ groups: [], hosts: [{ ...host, authMethod: "key" }] });
  useDialogs.setState({ confirm: vi.fn() });
  useHosts.setState({ hosts: [host] });
});
