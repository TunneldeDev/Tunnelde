import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import {
  ClipboardDirectoryPreference,
  validClipboardDirectory,
} from "@/features/settings/components/ClipboardDirectoryPreference";

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

describe("remote clipboard directory", () => {
  it("accepts POSIX root and preserves Unicode, spaces, and single quotes", () => {
    expect(validClipboardDirectory("/")).toBe(true);
    expect(validClipboardDirectory("/中文/agent's files")).toBe(true);
    expect(validClipboardDirectory("/.hidden/..name")).toBe(true);
  });

  it.each([
    "",
    "relative/path",
    " /tmp",
    "/tmp ",
    "/tmp/.",
    "/tmp/../folder",
    "/tmp/./folder",
    "/tmp\\folder",
    "/tmp\u001fpath",
    "/tmp\u0085path",
    "/tmp\u2028path",
    "/tmp\u2029path",
  ])("rejects an invalid remote path %j", (path) => {
    expect(validClipboardDirectory(path)).toBe(false);
  });

  it("applies the limit in UTF-8 bytes, including multibyte path components", () => {
    const path = "/" + "路".repeat(1365);
    expect(validClipboardDirectory(path)).toBe(true);
    expect(validClipboardDirectory(path + "a")).toBe(false);
  });

  it("discards stale drafts when the saved directory changes and later changes back", () => {
    const props = {
      label: "Remote upload directory",
      descriptionId: "clipboard-hint",
      modified: true,
      resetVersion: 0,
      onReset: vi.fn(),
      onApply: vi.fn(async () => true),
    };
    const view = render(<ClipboardDirectoryPreference {...props} value="/initial" />);
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "/draft" } });
    view.rerender(<ClipboardDirectoryPreference {...props} value="/new" />);
    expect(field).toHaveProperty("value", "/new");
    view.rerender(<ClipboardDirectoryPreference {...props} value="/initial" />);
    expect(field).toHaveProperty("value", "/initial");
  });

  it("rejects pasted line breaks before the browser can strip them and never saves on blur", async () => {
    const onApply = vi.fn(async () => true);
    render(
      <ClipboardDirectoryPreference
        value="/tmp/tunnelde-clipboard"
        label="Remote upload directory"
        descriptionId="clipboard-hint"
        modified={false}
        resetVersion={0}
        onReset={vi.fn()}
        onApply={onApply}
      />,
    );
    const field = screen.getByRole("textbox");
    expect(fireEvent.paste(field, { clipboardData: { getData: () => "/safe\n/unsafe" } })).toBe(
      false,
    );
    expect(field).toHaveProperty("value", "/tmp/tunnelde-clipboard");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(field, { target: { value: "/" } });
    fireEvent.blur(field);
    expect(onApply).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
    expect(onApply).toHaveBeenCalledExactlyOnceWith("/");
  });
});
