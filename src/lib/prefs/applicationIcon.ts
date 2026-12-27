import { createContext, useContext, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type { PluginInfo } from "@/lib/api/types";
import { brandMark } from "@/lib/brand";
import favicon from "../../../assets/brand/favicon.png";

export const ApplicationIconContext = createContext(brandMark);

export interface InstalledApplicationIcon {
  id: string;
  name: string;
  pluginName: string;
}

export function installedApplicationIcons(
  plugins: readonly Pick<PluginInfo, "id" | "name" | "enabled" | "applicationIcons">[],
): InstalledApplicationIcon[] {
  return plugins
    .filter((plugin) => plugin.enabled !== false)
    .flatMap((plugin) =>
      (plugin.applicationIcons ?? []).map((icon) => ({
        id: `${plugin.id}:${icon.id}`,
        name: icon.name,
        pluginName: plugin.name,
      })),
    )
    .sort((left, right) => left.id.localeCompare(right.id));
}

export function useApplicationIcon(): string {
  return useContext(ApplicationIconContext);
}

export function useApplicationIconSource(): string {
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    if (!isTauriEnvironment()) return;
    let disposed = false;
    let revision = 0;
    let unlisten: (() => void) | undefined;
    const refresh = async () => {
      const requested = ++revision;
      const value = await import("@/lib/api/ipc").then(
        ({ api }) => (typeof api.applicationIcon === "function" ? api.applicationIcon() : null),
        () => null,
      );
      if (!disposed && revision === requested) setSource(value);
    };
    void listen("application-icon://changed", () => void refresh()).then(
      (stop) => {
        if (disposed) {
          stop();
          return;
        }
        unlisten = stop;
        void refresh();
      },
      () => {
        if (!disposed) void refresh();
      },
    );
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  useEffect(() => {
    document
      .querySelector<HTMLLinkElement>('link[rel="icon"]')
      ?.setAttribute("href", source ?? favicon);
  }, [source]);
  return source ?? brandMark;
}

function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
