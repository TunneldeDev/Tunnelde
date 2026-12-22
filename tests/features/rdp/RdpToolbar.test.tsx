import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RdpToolbar } from "@/features/rdp/RdpToolbar";
import i18n, { loadAllCatalogues, setLanguage } from "@/i18n/i18n";
import { applicationLocales } from "@/i18n/locales";
import { readStylesheet } from "../../support/readStylesheet";

afterEach(async () => {
  await act(async () => {
    await setLanguage("en-US");
  });
});

describe("RDP toolbar", () => {
  it("keeps the recent RDP labels translated in every application locale", async () => {
    await loadAllCatalogues();
    const keys = [
      "advancedSettings",
      "advancedHint",
      "customResolution",
      "customWidth",
      "customHeight",
      "colorDepth",
      "bits",
      "connectionSpeed",
      "clipboardSync",
      "clipboardHint",
      "redirectPrinters",
      "printerHint",
      "bitmapCache",
      "bitmapCacheHint",
      "desktopComposition",
      "desktopCompositionHint",
      "applicationShortcuts",
      "applicationShortcutsHint",
      "cursorMode",
      "cursorModes.remote",
      "cursorModes.local",
      "cursorModes.both",
      "fullscreen",
      "exitFullscreen",
      "toolbar",
      "keyboardToolbarHint",
      "status.reconnecting",
      "reconnectProgress",
      "reconnectionFailed",
      "reconnectCertificateRequired",
    ];
    for (const locale of applicationLocales.filter((value) => value !== "en-US")) {
      for (const key of keys) {
        const message = i18n.getResource(locale, "translation", `rdp.${key}`);
        const english = i18n.getResource("en-US", "translation", `rdp.${key}`);
        expect(message, `${locale}: rdp.${key}`).toBeTypeOf("string");
        expect(String(message).trim(), `${locale}: rdp.${key}`).not.toBe("");
        expect(message, `${locale}: rdp.${key}`).not.toBe(english);
      }
    }
  });

  it("keeps every localized control usable in a narrow wrapping toolbar", async () => {
    await act(async () => {
      await setLanguage("de-DE");
    });
    const onDisplayChange = vi.fn();
    const onDisconnect = vi.fn();
    const onSecureAttention = vi.fn();
    const onToggleFullscreen = vi.fn();
    const style = document.createElement("style");
    style.textContent = [
      readStylesheet("src/styles/app.css"),
      readStylesheet("src/features/rdp/rdp.css"),
    ].join("\n");
    document.head.append(style);
    try {
      const { container } = render(
        <RdpToolbar
          endpoint="rdp.example.internal"
          status="connected"
          display="window"
          customWidth={1600}
          customHeight={900}
          onDisplayChange={onDisplayChange}
          onDisconnect={onDisconnect}
          onSecureAttention={onSecureAttention}
          onToggleFullscreen={onToggleFullscreen}
        />,
      );
      const toolbar = container.querySelector<HTMLElement>(".rdp-toolbar")!;
      const actions = container.querySelector<HTMLElement>(".rdp-toolbar__actions")!;
      expect(getComputedStyle(toolbar).flexWrap).toBe("wrap");
      expect(getComputedStyle(actions).minWidth).toBe("0");
      expect(getComputedStyle(screen.getByRole("button", { name: "Auflösung" })).maxWidth).toBe(
        "100%",
      );
      for (const button of container.querySelectorAll<HTMLButtonElement>(".td-btn")) {
        expect(getComputedStyle(button).maxWidth).toBe("100%");
        expect(getComputedStyle(button).whiteSpace).toBe("normal");
        expect(getComputedStyle(button).overflowWrap).toBe("anywhere");
      }

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Auflösung" }));
      });
      await act(async () => {
        fireEvent.click(
          await screen.findByRole("option", { name: "Benutzerdefinierte Auflösung (1600 × 900)" }),
        );
        fireEvent.click(screen.getByRole("button", { name: "Strg+Alt+Entf senden" }));
        fireEvent.click(screen.getByRole("button", { name: "Vollbild" }));
        fireEvent.click(screen.getByRole("button", { name: "Trennen" }));
      });
      expect(onDisplayChange).toHaveBeenCalledWith("custom");
      expect(onSecureAttention).toHaveBeenCalledOnce();
      expect(onToggleFullscreen).toHaveBeenCalledOnce();
      expect(onDisconnect).toHaveBeenCalledOnce();
    } finally {
      style.remove();
    }
  });
});
