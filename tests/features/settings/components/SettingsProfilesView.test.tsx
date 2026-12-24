import { useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import {
  SettingsProfilesView,
  type SettingsProfilesData,
  type SettingsProfilesServices,
} from "@/features/settings/components/SettingsProfilesView";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import { portableSettings, type SettingsDocument } from "@/lib/prefs/profiles";

vi.mock("@/store/preferences/settings", () => {
  throw new Error("Profiles view imported main settings owner");
});
vi.mock("@/store/preferences/settingsProfiles", () => {
  throw new Error("Profiles view imported main profiles owner");
});
vi.mock("@/store/ui/dialogs", () => {
  throw new Error("Profiles view imported main consent owner");
});
vi.mock("@/lib/api/ipc", () => {
  throw new Error("Profiles view imported direct IPC");
});

function fixture() {
  const snapshot = portableSettings(createDefaultSettings("windows"));
  const profile = {
    id: "work",
    name: "Work",
    settings: { ...snapshot, theme: "light" as const },
    updatedAt: 1,
  };
  const data: SettingsProfilesData = {
    snapshot,
    profiles: [profile],
    selectedId: "work",
    revision: "pc1:initial",
    saving: false,
    loading: false,
    busy: false,
    error: null,
    appDialogOpen: false,
    nativeAvailable: true,
  };
  const captured = new Map<string, unknown>();
  const services: SettingsProfilesServices = {
    useData: () => data,
    useViewState<T>(key: string, initial: T) {
      const [value, setValue] = useState<T>(() =>
        captured.has(key) ? (captured.get(key) as T) : initial,
      );
      captured.set(key, value);
      return [value, setValue];
    },
    useBusyGuard: vi.fn(),
    readCurrent: () => ({ saving: data.saving, busy: data.busy, revision: data.revision }),
    load: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    save: vi.fn(async () => true),
    saveCurrent: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    apply: vi.fn(async () => true),
    confirm: vi.fn(),
    importFile: vi.fn(async () => null),
    backup: vi.fn(),
    reviewHosts: vi.fn(),
    exportFile: vi.fn(async () => null),
    notify: vi.fn(),
  };
  const applied = vi.fn();
  const mount = (hasDraft = false) =>
    render(<SettingsProfilesView hasDraft={hasDraft} services={services} onApplied={applied} />);
  const imported: SettingsDocument = {
    format: "tunnelde-settings",
    version: 1,
    name: "Imported",
    settings: profile.settings,
  };
  return { data, services, captured, profile, snapshot, applied, mount, imported };
}
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

describe("settings profiles document-local boundary", () => {
  const review = {
    kind: "review" as const,
    token: "reviewed",
    backupAt: "2026-04-02T14:25:00Z",
    changed: ["theme"],
    canReplace: true,
    localHosts: null,
    remoteHosts: null,
  };
  const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
  function input(label: string, value: string) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  function openBackup(s3 = false) {
    const owner = fixture();
    owner.mount(true);
    fireEvent.click(button("Encrypted backup · WebDAV / S3"));
    if (s3) {
      fireEvent.click(button("Manual backup scope"));
      fireEvent.click(screen.getByRole("option", { name: "Saved hosts" }));
      fireEvent.click(button("Storage service"));
      fireEvent.click(screen.getByRole("option", { name: "S3" }));
    }
    input("Full HTTPS object URL", "https://fixture.invalid/a");
    input(s3 ? "Access key ID" : "WebDAV username", "account");
    input(s3 ? "Secret access key" : "WebDAV password", "fixture-secret");
    input("Backup passphrase", "local test passphrase");
    expect(owner.services.backup).not.toHaveBeenCalled();
    expect(JSON.stringify([...owner.captured])).not.toMatch(/fixture-secret|local test passphrase/);
    return owner;
  }

  it("requires review and matching passwords before a create-only upload", async () => {
    const { services } = openBackup();
    vi.mocked(services.backup)
      .mockResolvedValueOnce({ ...review, backupAt: null, canReplace: false })
      .mockResolvedValueOnce({ kind: "uploaded" });
    fireEvent.click(button("Review backup"));
    expect(screen.getByRole("status").textContent).toMatch(/checking/);
    expect(button("Cancel").disabled).toBe(true);
    await screen.findByLabelText("Repeat backup passphrase");
    input("Repeat backup passphrase", "typo");
    expect(button("Upload encrypted backup").disabled).toBe(true);
    input("Repeat backup passphrase", "local test passphrase");
    await act(async () => fireEvent.click(button("Upload encrypted backup")));
    expect(vi.mocked(services.backup).mock.calls.map(([r]) => r.action)).toEqual([
      { kind: "review" },
      { kind: "create", token: "reviewed" },
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("shows the destructive consequence and discards stale approval on conflict", async () => {
    const { services, applied } = openBackup();
    vi.mocked(services.backup)
      .mockResolvedValueOnce(review)
      .mockRejectedValueOnce({ message: "backup.conflict", details: "private" });
    await act(async () => fireEvent.click(button("Review backup")));
    fireEvent.click(button("Replace remote backup"));
    expect(screen.getByRole("alert").textContent).toMatch(/overwrite/);
    expect(services.backup).toHaveBeenCalledTimes(1);
    await act(async () => fireEvent.click(button("Replace remote backup")));
    expect(screen.getByRole("alert").textContent).toMatch(/data changed/);
    expect(screen.queryByText("Replace remote backup")).toBeNull();
    expect(applied).not.toHaveBeenCalled();
  });
  it("confirms draft loss and allows restore when no strong validator is available", async () => {
    const { services, applied } = openBackup();
    vi.mocked(services.backup)
      .mockResolvedValueOnce({ ...review, canReplace: false })
      .mockResolvedValueOnce({ kind: "restored" });
    await act(async () => fireEvent.click(button("Review backup")));
    expect(button("Replace remote backup").disabled).toBe(true);
    fireEvent.click(button("Restore settings"));
    expect(screen.getByText(/CSS draft/)).toBeTruthy();
    expect(applied).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(button("Restore settings")));
    expect(applied).toHaveBeenCalledOnce();
    expect(services.refresh).toHaveBeenCalledOnce();
  });
  it("routes S3 hosts into the independent main import review without applying settings", async () => {
    const { services, applied } = openBackup(true);
    vi.mocked(services.backup)
      .mockResolvedValueOnce({ ...review, localHosts: 0, remoteHosts: 2 })
      .mockResolvedValueOnce({ kind: "hostPreview", token: "import-id" });
    await act(async () => fireEvent.click(button("Review backup")));
    expect(button("Replace remote backup").disabled).toBe(true);
    await act(async () => fireEvent.click(button("Review hosts in main window")));
    const [request] = vi.mocked(services.backup).mock.calls[1]!;
    expect(request.scope).toBe("hosts");
    expect(request.credentials.provider).toBe("s3");
    expect(request.action.kind).toBe("restore");
    expect(services.reviewHosts).toHaveBeenCalledWith("import-id");
    expect(services.apply).not.toHaveBeenCalled();
    expect(applied).not.toHaveBeenCalled();
  });
  it("avoids asking for a new passphrase confirmation when both host sets are empty", async () => {
    const { services } = openBackup(true);
    vi.mocked(services.backup).mockResolvedValueOnce({
      ...review,
      backupAt: null,
      localHosts: 0,
      canReplace: false,
    });
    await act(async () => fireEvent.click(button("Review backup")));
    expect(screen.getByRole("alert").textContent).toMatch(/No saved hosts/);
    expect(screen.queryByText(/Confirm your passphrase/)).toBeNull();
    expect(button("Upload encrypted backup").disabled).toBe(true);
    expect(services.reviewHosts).not.toHaveBeenCalled();
  });
  it("masks unexpected errors and clears credentials on destination edits and close", async () => {
    const { services } = openBackup();
    vi.mocked(services.backup).mockRejectedValueOnce(new Error("sensitive server response"));
    await act(async () => fireEvent.click(button("Review backup")));
    expect(screen.getByRole("alert").textContent).not.toContain("sensitive");
    input("Full HTTPS object URL", "https://other.invalid/file");
    expect(button("Review backup").disabled).toBe(true);
    fireEvent.click(button("Cancel"));
    fireEvent.click(button("Encrypted backup · WebDAV / S3"));
    expect((screen.getByLabelText("Backup passphrase") as HTMLInputElement).value).toBe("");
  });
  it("captures the owner revision before consent and delegates only the saved identity", async () => {
    const owner = fixture();
    owner.mount(true);
    fireEvent.click(screen.getByRole("button", { name: "Manage settings profiles" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(owner.services.apply).not.toHaveBeenCalled();
    const confirmation = vi.mocked(owner.services.confirm).mock.calls[0]![0];
    owner.data.revision = "pc1:changed";
    await act(async () => confirmation.onConfirm());
    expect(owner.services.apply).toHaveBeenCalledWith({
      source: "saved",
      id: "work",
      revision: "pc1:initial",
    });
    expect(owner.applied).toHaveBeenCalledOnce();
  });

  it("keeps an imported preview across capture/remount and clears drafts only after successful apply", async () => {
    const owner = fixture();
    vi.mocked(owner.services.importFile).mockResolvedValue(owner.imported);
    const view = owner.mount();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Import settings…" })),
    );
    expect(owner.services.apply).not.toHaveBeenCalled();
    view.unmount();
    owner.mount();
    const dialog = screen.getByRole("dialog", { name: "Review imported settings" });
    expect(within(dialog).getByText("Imported")).toBeTruthy();
    vi.mocked(owner.services.apply).mockResolvedValueOnce(false);
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Apply" })));
    expect(owner.applied).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Review imported settings" })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
    expect(owner.services.apply).toHaveBeenLastCalledWith({
      source: "import",
      settings: owner.imported.settings,
    });
    expect(owner.applied).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("retains a naming draft and management context across remount", () => {
    const owner = fixture();
    const view = owner.mount();
    fireEvent.click(screen.getByRole("button", { name: "Manage settings profiles" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename profile" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Profile name" }), {
      target: { value: "Personal draft" },
    });
    view.unmount();
    owner.mount();
    expect((screen.getByRole("textbox", { name: "Profile name" }) as HTMLInputElement).value).toBe(
      "Personal draft",
    );
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("dialog", { name: "Manage settings profiles" })).toBeTruthy();
    expect(owner.services.save).not.toHaveBeenCalled();
  });

  it("updates through saveCurrent after consent rather than submitting a stale rendered body", async () => {
    const owner = fixture();
    owner.mount();
    fireEvent.click(screen.getByRole("button", { name: "Update profile" }));
    expect(owner.services.saveCurrent).not.toHaveBeenCalled();
    owner.data.snapshot = { ...owner.snapshot, theme: "dark" };
    await act(async () => vi.mocked(owner.services.confirm).mock.calls[0]![0].onConfirm());
    expect(owner.services.saveCurrent).toHaveBeenCalledWith("work", "Work");
    expect(owner.services.save).not.toHaveBeenCalled();
  });

  it("does not apply a saved profile without an owner revision or while owner is busy", async () => {
    const owner = fixture();
    owner.data.revision = null;
    owner.mount();
    fireEvent.click(screen.getByRole("button", { name: "Manage settings profiles" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
    expect(owner.services.apply).not.toHaveBeenCalled();
    expect(owner.services.notify).toHaveBeenCalledWith(i18n.t("profiles.conflict"), "error");
    fireEvent.click(screen.getByRole("button", { name: "Manage settings profiles" }));
    owner.data.busy = true;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
    expect(owner.services.apply).not.toHaveBeenCalled();
  });

  it("keeps cancellation silent and reports chooser failures through the owner", async () => {
    const owner = fixture();
    owner.mount();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Import settings…" })),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(owner.services.notify).not.toHaveBeenCalled();
    vi.mocked(owner.services.importFile).mockRejectedValueOnce(
      new Error("Fixture chooser unavailable"),
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Import settings…" })),
    );
    expect(owner.services.notify).toHaveBeenCalledWith("Fixture chooser unavailable", "error");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Export current settings…" })),
    );
    expect(owner.services.exportFile).toHaveBeenCalledWith("Work", owner.snapshot);
    expect(owner.services.notify).toHaveBeenCalledTimes(1);
  });
});
