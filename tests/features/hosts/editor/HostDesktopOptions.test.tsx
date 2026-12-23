import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { Fixture, begin, editing } from "./fixture";
import { DEFAULT_RDP_OPTIONS } from "@/features/rdp/options";
import { desktopHostProfile } from "@/lib/api/desktopHosts";
import { api } from "@/lib/api/ipc";
import type { Host } from "@/lib/api/types";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import { useWorkspace } from "@/store/workspace";

vi.mock("@/lib/api/desktopHosts", () => ({ desktopHostProfile: vi.fn() }));
vi.mock("@/lib/api/ipc", () => ({ api: { saveHostEditor: vi.fn(), credentialStatus: vi.fn() } }));

const host: Host = {
  id: "desktop",
  protocol: "rdp",
  name: "Desktop",
  host: "desktop.test",
  port: 3389,
  username: "alex",
  authMethod: "agent",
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
const options = {
  domain: "OFFICE",
  display: "1920x1080" as const,
  clipboardSync: false,
  fit: false,
};
const inspect = vi.mocked(desktopHostProfile);
const save = vi.mocked(api.saveHostEditor);
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const submit = () => fireEvent.click(button("Save"));
const advanced = () =>
  fireEvent.click(screen.getByText(i18n.t("rdp.advancedSettings"), { selector: "summary" }));
const input = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const select = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
const waitForSave = () => waitFor(() => expect(button("Save").disabled).toBe(false));

beforeEach(async () => {
  vi.resetAllMocks();
  await i18n.changeLanguage("en-US");
  inspect.mockResolvedValue({ password: null, remembered: true, options });
  save.mockResolvedValue({ host, credentialError: null });
  useHosts.setState({ groups: [], hosts: [host] });
  useWorkspace.setState({ renameHost: vi.fn(), openHost: vi.fn() });
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  begin(host);
});

it("inspects without reading a password and saves options and fields once in the same panel", async () => {
  render(<Fixture />);
  await waitForSave();
  expect(inspect).toHaveBeenCalledExactlyOnceWith({
    action: "inspect",
    target: { hostId: host.id, protocol: "rdp", host: host.host, port: 3389, username: "alex" },
  });
  expect(api.credentialStatus).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Password")).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>(i18n.t("rdp.domain")).value).toBe("OFFICE");
  input("Name", "Work");
  advanced();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1);
  const clipboard = screen.getByRole("switch", { name: i18n.t("rdp.clipboardSync") });
  expect(clipboard.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(clipboard);
  select(i18n.t("rdp.customResolution"));
  input(i18n.t("rdp.customWidth"), "1800");
  fireEvent.blur(screen.getByLabelText(i18n.t("rdp.customWidth")));
  expect(save).not.toHaveBeenCalled();
  advanced();
  submit();
  await waitFor(() => expect(editing()).toBe(false));
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      id: host.id,
      input: expect.objectContaining({ name: "Work" }),
      credential: { action: "keep" },
      desktop: {
        previous: { target: expect.objectContaining({ hostId: host.id }), options },
        options: expect.objectContaining({
          domain: "OFFICE",
          display: "custom",
          customWidth: 1800,
          clipboardSync: true,
        }),
      },
    }),
  );
  expect(inspect).toHaveBeenCalledOnce();
});

it("restores only the advanced draft and discards every edit on Cancel", async () => {
  render(<Fixture />);
  await waitForSave();
  input(i18n.t("rdp.domain"), "OTHER");
  expect(screen.getByText(i18n.t("host.passwordRemoveHint"))).toBeTruthy();
  expect(screen.queryByRole("button", { name: i18n.t("host.removePassword") })).toBeNull();
  advanced();
  fireEvent.click(button(i18n.t("rdp.restoreDefaults")));
  expect(
    screen.getByRole("radio", { name: i18n.t("rdp.followWindow") }).getAttribute("aria-checked"),
  ).toBe("true");
  expect(screen.getByLabelText<HTMLInputElement>(i18n.t("rdp.domain")).value).toBe("OTHER");
  fireEvent.click(button("Cancel"));
  expect(save).not.toHaveBeenCalled();
  expect(inspect).toHaveBeenCalledOnce();
});

it("creates RDP with one password and one settings draft, retrying vault failure on the same host", async () => {
  begin(null);
  save.mockResolvedValueOnce({ host, credentialError: new Error("Vault unavailable") });
  render(<Fixture />);
  select("RDP");
  input("Name", host.name);
  input("Host", host.host);
  input("User", host.username);
  input(i18n.t("rdp.domain"), "OFFICE");
  input("Password", "fixture");
  advanced();
  fireEvent.click(screen.getByRole("switch", { name: i18n.t("rdp.clipboardSync") }));
  submit();
  await screen.findByText(/Vault unavailable/);
  expect(save.mock.calls[0]![0]).toMatchObject({
    id: null,
    input: { protocol: "rdp", port: 3389 },
    credential: { action: "save", password: "fixture" },
    desktop: {
      options: {
        ...DEFAULT_RDP_OPTIONS,
        domain: "OFFICE",
        display: "window",
        clipboardSync: false,
      },
    },
  });
  expect(JSON.stringify(save.mock.calls[0]![0].desktop)).not.toContain("fixture");
  submit();
  await waitFor(() => expect(editing()).toBe(false));
  expect(save.mock.calls[1]![0]).toMatchObject({
    id: host.id,
    desktop: { previous: { options: save.mock.calls[0]![0].desktop!.options } },
    credential: { action: "save", password: "fixture" },
  });
  expect(inspect).not.toHaveBeenCalled();
});

it("protects unread desktop settings from click and form submission, then retries without losing fields", async () => {
  inspect.mockRejectedValueOnce(new Error("Missing preferences"));
  render(<Fixture />);
  await screen.findByText("Missing preferences");
  input("Name", "Retry");
  expect(button("Save").disabled).toBe(true);
  fireEvent.submit(screen.getByLabelText<HTMLInputElement>("Name").form!);
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(button("Retry"));
  await waitForSave();
  submit();
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]![0]).toMatchObject({
    input: { name: "Retry" },
    desktop: { options: { domain: "OFFICE", display: "1920x1080" } },
  });
});

it("keeps VNC scaling separate from RDP settings when switching protocols", async () => {
  const vnc = { ...host, protocol: "vnc" as const, port: 5900 };
  begin(vnc);
  inspect.mockResolvedValueOnce({
    password: null,
    remembered: false,
    options: { domain: "", display: "window", fit: false },
  });
  render(<Fixture />);
  await waitForSave();
  const fit = screen.getByRole("switch", { name: i18n.t("vnc.fit") });
  expect(fit.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(fit);
  select("RDP");
  input(i18n.t("rdp.domain"), "OTHER");
  select("VNC");
  expect(screen.queryByText(i18n.t("rdp.advancedSettings"))).toBeNull();
  submit();
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]![0].desktop?.options).toEqual({
    domain: "",
    display: "window",
    fit: true,
  });
});

it("validates before saving and connects the committed endpoint from the save menu", async () => {
  begin(null);
  render(<Fixture />);
  select("RDP");
  const connect = vi
    .spyOn(useWorkspace.getState(), "openRemoteDesktop")
    .mockImplementation(() => {});
  const saveAndConnect = () => {
    fireEvent.click(button("Save options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save and connect" }));
  };
  saveAndConnect();
  expect(document.activeElement).toBe(screen.getByLabelText("Name"));
  expect(save).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
  input("Name", host.name);
  input("Host", host.host);
  saveAndConnect();
  await waitFor(() => expect(connect).toHaveBeenCalledOnce());
  expect(connect).toHaveBeenCalledWith({
    hostId: host.id,
    host: host.host,
    port: host.port,
    username: host.username,
  });
  expect(editing()).toBe(false);
});
