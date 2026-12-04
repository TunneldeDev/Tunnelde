import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { AboutPage } from "@/features/about/AboutPage";

const diagnostics = vi.hoisted(() => vi.fn(async () => ({
  build: { version: "2.10.0", sha: "abc123", dirty: false },
  panels: [{ panelId: "plugin:sample:main", windowId: "main", generation: 4 }],
})));
const clipboard = vi.hoisted(() => vi.fn(async (_text: string) => undefined));

vi.mock("@/lib/api/ipc", () => ({
  api: { panelWindowDiagnostics: diagnostics, clipboardWriteText: clipboard },
  isTauri: () => true,
}));

it("copies the redacted native panel diagnostics snapshot", async () => {
  render(<AboutPage />);
  fireEvent.click(screen.getByRole("button", { name: "Copy panel diagnostics" }));
  await waitFor(() => expect(diagnostics).toHaveBeenCalledOnce());
  await waitFor(() => expect(clipboard).toHaveBeenCalledOnce());
  expect(JSON.parse(clipboard.mock.calls[0]![0] as string)).toMatchObject({
    build: { sha: "abc123" },
    panels: [{ panelId: "plugin:sample:main" }],
  });
});
