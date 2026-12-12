import { applicationLocales } from "@/i18n/locales";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  applyAppearance,
  observeSystemAppearance,
  resolveLanguage,
  resolveMotion,
  resolveTheme,
  validateUserCss,
} from "@/lib/prefs/appearance";
import { createDefaultSettings, DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

afterEach(() => vi.restoreAllMocks());

describe("appearance preferences", () => {
  it("uses the platform title bar defaults with system theme, 14px mono and no right panel", () => {
    expect(createDefaultSettings("windows").titleBarStyle).toBe("compact");
    expect(createDefaultSettings("macos").titleBarStyle).toBe("system");
    expect(createDefaultSettings("linux").titleBarStyle).toBe("system");
    expect(DEFAULT_SETTINGS.theme).toBe("system");
    expect(DEFAULT_SETTINGS.monoFontSize).toBe(14);
    expect(DEFAULT_SETTINGS.rightPanel).toBe(false);
  });

  it("resolves system motion and respects explicit full/reduced choices", () => {
    expect(resolveMotion("system", true)).toBe("reduced");
    expect(resolveMotion("system", false)).toBe("full");
    expect(resolveMotion("full", true)).toBe("full");
    expect(resolveMotion("reduced", false)).toBe("reduced");
  });

  it("updates system motion and theme live, and releases OS listeners", () => {
    const theme = Object.assign(new EventTarget(), { matches: false });
    const motion = Object.assign(new EventTarget(), { matches: false });
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => (query.includes("reduced-motion") ? motion : theme) as MediaQueryList,
    );
    let settings = { ...DEFAULT_SETTINGS };
    applyAppearance(settings);
    const stop = observeSystemAppearance(() => settings);
    expect(document.documentElement.dataset.motion).toBe("full");
    motion.matches = true;
    motion.dispatchEvent(new Event("change"));
    expect(document.documentElement.dataset.motion).toBe("reduced");
    theme.matches = true;
    theme.dispatchEvent(new Event("change"));
    expect(document.documentElement.dataset.theme).toBe("light");
    settings = { ...settings, motion: "full" };
    applyAppearance(settings);
    motion.dispatchEvent(new Event("change"));
    expect(document.documentElement.dataset.motion).toBe("full");
    expect(document.documentElement.dataset.motionPreference).toBe("full");
    stop();
    settings = { ...settings, motion: "system" };
    motion.dispatchEvent(new Event("change"));
    expect(document.documentElement.dataset.motion).toBe("full");
  });

  it("keeps unchanged user CSS nodes intact during unrelated settings updates", () => {
    const settings = { ...DEFAULT_SETTINGS, userCss: ":root { --custom-token: red; }" };
    applyAppearance(settings);
    const style = document.getElementById("td-user-css")!;
    const observer = new MutationObserver(() => {});
    observer.observe(style, { childList: true, characterData: true, subtree: true });
    applyAppearance({ ...settings, monitorIntervalMs: 10000 });
    expect(document.getElementById("td-user-css")).toBe(style);
    expect(observer.takeRecords()).toHaveLength(0);
    applyAppearance({ ...settings, userCss: ":root { --custom-token: blue; }" });
    expect(observer.takeRecords().length).toBeGreaterThan(0);
    observer.disconnect();
    style.remove();
  });
});

describe("resolveTheme", () => {
  it("follows the system when asked", () => {
    expect(resolveTheme("system", true)).toBe("light");
    expect(resolveTheme("system", false)).toBe("dark");
  });

  it("keeps an explicit choice", () => {
    expect(resolveTheme("dark", true)).toBe("dark");
    expect(resolveTheme("light", false)).toBe("light");
  });
});

describe("resolveLanguage", () => {
  it("matches Chinese scripts before regions and preserves regional writing systems", () => {
    for (const candidate of ["zh-TW", "zh-HK", "zh-MO", "zh-Hant", "zh-Hant-CN", "ZH_hAnT_tw"]) {
      expect(resolveLanguage("system", candidate)).toBe("zh-TW");
    }
    for (const candidate of ["zh", "zh-CN", "zh-SG", "zh-Hans", "zh-Hans-TW"]) {
      expect(resolveLanguage("system", candidate)).toBe("zh-CN");
    }
  });

  it("matches registered language families in OS preference order", () => {
    const cases = [
      ["en-GB", "en-US"],
      ["ja", "ja-JP"],
      ["ko-KR", "ko-KR"],
      ["de-AT", "de-DE"],
      ["fr-CA", "fr-FR"],
      ["es-MX", "es-ES"],
      ["pt-PT", "pt-BR"],
      ["ru", "ru-RU"],
    ];
    for (const [candidate, expected] of cases) {
      expect(resolveLanguage("system", candidate)).toBe(expected);
    }
    expect(resolveLanguage("system", ["zh-CN", "en-US"])).toBe("zh-CN");
    expect(resolveLanguage("system", ["en-US", "zh-CN"])).toBe("en-US");
    expect(resolveLanguage("system", ["fr-FR", "zh-CN", "en-US"])).toBe("fr-FR");
    expect(resolveLanguage("system", ["invalid!", "it-IT", "ja-JP", "de-DE"])).toBe("ja-JP");
  });

  it("prefers every explicit registered language", () => {
    for (const locale of applicationLocales) {
      expect(resolveLanguage(locale, ["en-US", "zh-CN"])).toBe(locale);
    }
  });

  it("defaults to English without a usable language", () => {
    for (const candidates of [[], ["invalid!", "it-IT"], ["zhgarbage", "english"], [" "]]) {
      expect(resolveLanguage("system", candidates)).toBe("en-US");
    }
  });
});

describe("validateUserCss", () => {
  it("accepts token overrides", () => {
    expect(validateUserCss(":root { --td-accent: #35e0ff; }").ok).toBe(true);
  });

  it("accepts local data urls", () => {
    expect(validateUserCss(".x { background: url(data:image/png;base64,AAA); }").ok).toBe(true);
  });

  it("rejects imports", () => {
    expect(validateUserCss('@import "theme.css";').reason).toBe("import");
  });

  it("rejects remote urls", () => {
    expect(validateUserCss(".x { background: url(https://example.com/a.png); }").reason).toBe(
      "external",
    );
    expect(validateUserCss(".x { background: url('//cdn.example.com/a.png'); }").reason).toBe(
      "external",
    );
  });
});
