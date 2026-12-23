import { useWorkspace } from "@/store/workspace";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { FileRemoteDialog } from "@/features/sftp/components/FileRemoteDialog";
import type { Host, SshSession } from "@/lib/api/types";
import { useHosts } from "@/store/hosts/hosts";
import { useSsh } from "@/store/session/ssh";
import { useDialogs } from "@/store/ui/dialogs";

vi.mock("@/features/connect/ConnectDialog", () => ({
  ConnectDialog: () => <div>Connection prompt</div>,
}));

const host: Host = {
  id: "host",
  groupId: null,
  name: "Server",
  host: "new.example",
  port: 22,
  username: "alice",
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
const session: SshSession = {
  id: "session",
  hostId: "host",
  title: "Server",
  address: "alice@old.example:22",
  cols: 80,
  rows: 24,
  connectedAt: 0,
};
const desktopHosts: Host[] = [
  { ...host, id: "rdp", name: "RDP desktop", protocol: "rdp" },
  { ...host, id: "vnc", name: "VNC desktop", protocol: "vnc" },
];

beforeEach(() => {
  useHosts.setState({ hosts: [host] });
  useSsh.setState({ sessions: [] });
  useDialogs.setState({ dialog: { kind: "none" } });
});

describe("remote file connection selection", () => {
  it.each([
    { label: "no saved profiles", hosts: [], query: "" },
    { label: "only RDP profiles", hosts: desktopHosts.slice(0, 1), query: "" },
    { label: "only VNC profiles", hosts: desktopHosts.slice(1), query: "" },
    { label: "only RDP/VNC profiles", hosts: desktopHosts, query: "" },
    { label: "only RDP/VNC profiles matching a search", hosts: desktopHosts, query: "desktop" },
  ])("offers add-host guidance and creation with $label", ({ hosts, query }) => {
    useHosts.setState({ hosts });
    const closed = vi.fn();
    const connected = vi.fn();
    render(<FileRemoteDialog onClose={closed} onConnected={connected} />);
    if (query) {
      fireEvent.change(screen.getByRole("textbox", { name: "Search saved hosts…" }), {
        target: { value: query },
      });
    }

    expect(screen.getByText("Add a host to connect directly to its files.")).toBeTruthy();
    expect(screen.queryByText("No matching items")).toBeNull();
    expect(screen.queryByRole("button", { name: /desktop/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New host" }));
    expect(closed).toHaveBeenCalledOnce();
    expect(useWorkspace.getState().tabs.some((tab) => tab.hostEdit && !tab.hostId)).toBe(true);
    expect(connected).not.toHaveBeenCalled();
  });

  it.each([
    ["explicit SSH", "ssh"],
    ["legacy SSH", undefined],
  ] as const)("shows no matches when a search excludes an eligible %s profile", (_, protocol) => {
    useHosts.setState({ hosts: [...desktopHosts, { ...host, protocol }] });
    render(<FileRemoteDialog onClose={vi.fn()} onConnected={vi.fn()} />);
    const search = screen.getByRole("textbox", { name: "Search saved hosts…" });
    for (const query of ["desktop", "@protocol:rdp"]) {
      fireEvent.change(search, { target: { value: query } });
      expect(screen.getByText("No matching items")).toBeTruthy();
      expect(screen.queryByText("Add a host to connect directly to its files.")).toBeNull();
      expect(screen.queryByRole("button", { name: /Server|desktop/i })).toBeNull();
      expect(screen.getByRole("button", { name: "New host" })).toBeTruthy();
    }

    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByRole("button", { name: /Server/ })).toBeTruthy();
    expect(screen.queryByText("No matching items")).toBeNull();
    expect(screen.queryByRole("button", { name: /desktop/i })).toBeNull();
  });

  it("retains favorite and numeric name order and searches explicit and legacy SSH profiles", () => {
    useHosts.setState({
      hosts: [
        ...desktopHosts,
        { ...host, id: "ssh-10", name: "Server 10", protocol: "ssh" },
        { ...host, id: "legacy-2", name: "Server 2" },
        { ...host, id: "favorite", name: "Server 20", protocol: "ssh", favorite: true },
      ],
    });
    render(<FileRemoteDialog onClose={vi.fn()} onConnected={vi.fn()} />);
    const orderedHosts = ["Server 20", "Server 2", "Server 10"].map((name) =>
      screen.getByRole("button", { name: new RegExp(`^${name} `) }),
    );
    expect(screen.getAllByRole("button", { name: /^Server/ })).toEqual(orderedHosts);

    const search = screen.getByRole("textbox", { name: "Search saved hosts…" });
    fireEvent.change(search, { target: { value: "@protocol:ssh" } });
    expect(screen.getAllByRole("button", { name: /^Server/ })).toEqual(orderedHosts);
    expect(screen.queryByRole("button", { name: /desktop/i })).toBeNull();

    fireEvent.change(search, { target: { value: "Server 2" } });
    expect(screen.getAllByRole("button", { name: /^Server/ })).toEqual(orderedHosts.slice(0, 2));
  });

  it("opens a connection prompt when the saved address differs from the old connection", () => {
    useSsh.setState({ sessions: [session] });
    const connected = vi.fn();
    render(<FileRemoteDialog onClose={vi.fn()} onConnected={connected} />);
    expect(screen.queryByText("Connected")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Server/ }));
    expect(screen.getByText("Connection prompt")).toBeTruthy();
    expect(connected).not.toHaveBeenCalled();
  });

  it.each([
    ["explicit SSH", "ssh"],
    ["legacy SSH", undefined],
  ] as const)(
    "reuses an existing session matching the current saved %s connection",
    (_, protocol) => {
      useHosts.setState({ hosts: [{ ...host, protocol }] });
      const current = { ...session, address: "alice@new.example:22" };
      useSsh.setState({ sessions: [session, current] });
      const connected = vi.fn();
      render(<FileRemoteDialog onClose={vi.fn()} onConnected={connected} />);
      expect(screen.getByText("Connected")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Server/ }));
      expect(connected).toHaveBeenCalledWith(current);
    },
  );
});
