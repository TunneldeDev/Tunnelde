import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RdpAdvancedSettingsDialog } from "@/features/rdp/RdpAdvancedSettings";
import { DEFAULT_RDP_OPTIONS } from "@/features/rdp/options";
import { rdpSettingsRequireReconnect } from "@/features/rdp/settings";
import "@/i18n/i18n";

describe("RDP settings application", () => {
  it.each([
    { colorDepth: 16 },
    { connectionSpeed: "lan" },
    { bitmapCache: false },
    { desktopComposition: true },
    { redirectPrinters: true },
    { clipboardSync: false },
  ] as const)("requires reconnection for transport setting %j", (change) => {
    expect(
      rdpSettingsRequireReconnect(DEFAULT_RDP_OPTIONS, { ...DEFAULT_RDP_OPTIONS, ...change }),
    ).toBe(true);
  });
  it.each([
    { cursorMode: "both" },
    { applicationShortcuts: false },
    { customWidth: 1920 },
    { customHeight: 1080 },
    {},
  ] as const)("applies live setting %j without reconnection", (change) => {
    expect(
      rdpSettingsRequireReconnect(DEFAULT_RDP_OPTIONS, { ...DEFAULT_RDP_OPTIONS, ...change }),
    ).toBe(false);
  });

  function open(connected = false, result = true, needsPassword = false, canPersist = false) {
    const onSave = vi.fn().mockResolvedValue(result);
    const onClose = vi.fn();
    render(
      <RdpAdvancedSettingsDialog
        open
        connected={connected}
        canPersist={canPersist}
        needsPassword={needsPassword}
        value={DEFAULT_RDP_OPTIONS}
        display="window"
        onSave={onSave}
        onClose={onClose}
      />,
    );
    return { onSave, onClose };
  }

  it("only defers a saved host reconnect after explicitly saving its defaults", async () => {
    const { onSave } = open(true, true, false, true);
    fireEvent.click(screen.getByRole("switch", { name: "Clipboard synchronization" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const later = screen.getByRole("button", { name: "Save, reconnect later" });
    expect(later).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Save and reconnect now" })).toHaveProperty(
      "disabled",
      false,
    );
    fireEvent.click(screen.getByRole("switch", { name: "Save as host defaults" }));
    fireEvent.click(later);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledExactlyOnceWith(
        { ...DEFAULT_RDP_OPTIONS, clipboardSync: false },
        "window",
        false,
        undefined,
        true,
      ),
    );
  });

  it("asks for a one-time password before interrupting an unsaved desktop", async () => {
    const { onSave } = open(true, false, true);
    fireEvent.click(screen.getByRole("switch", { name: "Clipboard synchronization" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const reconnect = screen.getByRole("button", { name: "Save and reconnect now" });
    expect(reconnect).toHaveProperty("disabled", true);
    const password = screen.getByLabelText("Password");
    fireEvent.change(password, { target: { value: "one-time" } });
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(reconnect);
    await waitFor(() => expect(password).toHaveProperty("value", ""));
    expect(onSave).toHaveBeenCalledWith(expect.anything(), "window", true, "one-time");
    fireEvent.change(password, { target: { value: "unused" } });
    fireEvent.click(screen.getByRole("button", { name: "Save, reconnect later" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith(expect.anything(), "window", false),
    );
  });

  it("keeps edits as a draft until Save and restores defaults without saving", async () => {
    const { onSave } = open();
    fireEvent.click(screen.getByRole("switch", { name: "Clipboard synchronization" }));
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Restore defaults" }));
    expect(
      screen
        .getByRole("switch", { name: "Clipboard synchronization" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("radio", { name: "Show both cursors" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        { ...DEFAULT_RDP_OPTIONS, cursorMode: "both" },
        "window",
        false,
      ),
    );
  });

  it.each([
    ["Save, reconnect later", false],
    ["Save and reconnect now", true],
  ] as const)("honors the %s confirmation", async (label, reconnect) => {
    const { onSave, onClose } = open(true);
    fireEvent.click(screen.getByRole("switch", { name: "Clipboard synchronization" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: label }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        { ...DEFAULT_RDP_OPTIONS, clipboardSync: false },
        "window",
        reconnect,
      ),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("retains its draft when saving or reconnecting fails", async () => {
    const { onSave, onClose } = open(true, false);
    fireEvent.click(screen.getByRole("switch", { name: "Clipboard synchronization" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and reconnect now" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save, reconnect later" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save, reconnect later" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith(
        { ...DEFAULT_RDP_OPTIONS, clipboardSync: false },
        "window",
        false,
      ),
    );
  });
});
