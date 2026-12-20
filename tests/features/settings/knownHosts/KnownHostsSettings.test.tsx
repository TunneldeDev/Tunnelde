import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import {
  KnownHostsSettings,
  KnownHostsSettingsWindow,
} from "@/features/settings/knownHosts/KnownHostsSettings";
import type { SettingsCall } from "@/features/settings/window/protocol";

const entry = {
  host: "server",
  port: 22,
  algorithm: "ssh-ed25519",
  fingerprint: "SHA256:observed",
  updatedAt: 1,
};

describe("trusted hosts inside Security", () => {
  it("starts collapsed, loads on disclosure and retains search across collapsing", async () => {
    const client = {
      knownHostsList: vi.fn(async () => [entry]),
      knownHostsForget: vi.fn(async () => true),
    };
    const { container } = render(<KnownHostsSettings client={client} />);
    const disclosure = container.querySelector("details")!;
    expect(disclosure.open).toBe(false);
    expect(client.knownHostsList).not.toHaveBeenCalled();
    fireEvent.click(disclosure.querySelector("summary")!);
    const table = await screen.findByRole("table", { name: "Trusted hosts" });
    await within(table).findByRole("cell", { name: "server:22" });
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "@algorithm:ssh-ed25519" } });
    fireEvent.click(disclosure.querySelector("summary")!);
    fireEvent.click(disclosure.querySelector("summary")!);
    expect((search as HTMLInputElement).value).toBe("@algorithm:ssh-ed25519");
    expect(screen.getByRole("table")).toBe(table);
  });

  it("routes refresh and revision-checked forget through the floating Settings owner", async () => {
    const call = vi.fn(async (method: string) => (method === "knownHosts_list" ? [entry] : true));
    const { container } = render(<KnownHostsSettingsWindow call={call as SettingsCall} />);
    fireEvent.click(container.querySelector("summary")!);
    await screen.findByRole("cell", { name: "server:22" });
    expect(call).toHaveBeenCalledWith("knownHosts_list");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Forget" })));
    const confirm = await screen.findByRole("dialog");
    await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Forget" })));
    await waitFor(() => expect(call).toHaveBeenCalledWith("knownHosts_forget", entry));
  });
});
