import { beforeEach, describe, expect, it } from "vitest";
import i18n, { loadAllCatalogues } from "@/i18n/i18n";
import { applicationLocales } from "@/i18n/locales";
import { chapters, pathLabel, steps } from "@/features/tour/catalog";
import { createStepSearch } from "@/features/tour/search";
import { bindingsFor, shortcutCommands } from "@/lib/keyboard/registry";
import { runWorkbenchCommand } from "@/lib/keyboard/actions";
import { useTour } from "@/features/tour/state";

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  useTour.setState({ open: false, last: null });
});

describe("built-in tours", () => {
  it("keeps every chapter and lesson addressable, with translated paths in every locale", async () => {
    await loadAllCatalogues();
    expect(new Set(chapters.map(({ id }) => id)).size).toBe(chapters.length);
    expect(new Set(steps.map(({ id }) => id)).size).toBe(steps.length);
    for (const chapter of chapters) expect(chapter.steps.length).toBeGreaterThan(0);
    for (const locale of applicationLocales) {
      const t = i18n.getFixedT(locale);
      const search = createStepSearch(t);
      expect(search(t("nav.settings"))[0]?.id, locale).toBe("preferences");
      expect(search(t("plugins.marketplace"))[0]?.id, locale).toBe("market");
      expect(search(t("settings.knownHosts"))[0]?.id, locale).toBe("trusted");
      expect(search(t("tour.aliases.quickConnect"))[0]?.id, locale).toBe("quickConnect");
      for (const chapter of chapters)
        expect(search(t(`tour.chapters.${chapter.id}`))[0]?.id, locale).toBe(chapter.steps[0]?.id);
      for (const step of steps) {
        expect(search(t(`tour.steps.${step.id}.title`))[0]?.id, locale).toBe(step.id);
        const keys = [
          `tour.chapters.${step.chapter.id}`,
          `tour.steps.${step.id}.title`,
          `tour.steps.${step.id}.body`,
          ...step.path,
        ];
        for (const key of keys)
          expect(i18n.getResource(locale, "translation", key), `${locale} ${key}`).toBeTruthy();
        expect(pathLabel(step, t).trim()).not.toBe("");
      }
    }
  });

  it("ranks task titles ahead of body mentions and understands mixed-language searches", () => {
    const t = i18n.getFixedT("zh-CN");
    return loadAllCatalogues().then(() => {
      const search = createStepSearch(t);
      const find = (query: string) => search(query).map(({ id }) => id);
      expect(find("设置")[0]).toBe("preferences");
      expect(find("Settings")[0]).toBe("preferences");
      expect(find("安全")[0]).toBe("trusted");
      expect(find("已知主机")[0]).toBe("trusted");
      expect(find("快速连接")[0]).toBe("quickConnect");
      expect(find("ＳＳＨ连接")[0]).toBe("sshAddress");
      expect(find("连接SSH")[0]).toBe("sshAddress");
      expect(find("私钥")[0]).toBe("auth");
      expect(find("文件")[0]).toBe("browse");
      expect(find("转发")[0]).toBe("forwardHost");
      expect(find("rdp")[0]).toBe("rdp");
      expect(find("SSH")[0]).toBe("sshAddress");
      expect(find("SOCKS5")[0]).toBe("proxy");
      expect(find("SSHFS")[0]).toBe("mounts");
      expect(find("插件市场")[0]).toBe("market");
      expect(find("文件 限速")).toContain("limits");
      expect(find("信任主机")[0]).toBe("trusted");
      expect(find("指纹")).toEqual(expect.arrayContaining(["rdp", "save", "trusted"]));
      expect(find("SFTP 上传")).toContain("transfer");
      expect(find("跳板")).toContain("jump");
      expect(find("KNOWN_HOSTS")).toContain("trusted");
      expect(find("＠ｐｏｒｔ：４４３")).toContain("processes");
      expect(find("xxxxxxxxx")).toEqual([]);
    });
  });

  it("exposes the guide to the palette and shortcut editor without reserving a shortcut", () => {
    expect(shortcutCommands([]).find((item) => item.id === "tour.open")).toMatchObject({
      scope: "workbench",
      label: "tour.title",
    });
    expect(bindingsFor("tour.open", {})).toEqual([]);
    expect(runWorkbenchCommand("tour.open")).toBe(true);
    expect(useTour.getState().open).toBe(true);
  });
});
