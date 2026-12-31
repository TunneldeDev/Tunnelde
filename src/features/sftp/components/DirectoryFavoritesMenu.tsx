import { ArrowLeft, Folder, Star, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Menu, type MenuAction } from "@/components/ui/overlay/Menu";
import { isFavoriteDirectory } from "@/lib/files/directoryFavorites";
import { toast } from "@/store/ui/toasts";

export interface DirectoryFavoritesActions {
  paths: readonly string[];
  currentDirectoryAvailable: boolean;
  setSaved: (path: string, saved: boolean) => Promise<void>;
  navigate: (path: string) => void;
}

export function DirectoryFavoritesMenu({
  path,
  favorites,
}: {
  path: string;
  favorites: DirectoryFavoritesActions;
}) {
  const { t } = useTranslation();
  const [removing, setRemoving] = useState(false);
  const [saving, setSaving] = useState(false);
  const saved = favorites.paths.includes(path);
  const setSaved = async (target: string, value: boolean) => {
    setSaving(true);
    try {
      await favorites.setSaved(target, value);
    } catch (error) {
      const atLimit = error instanceof Error && error.message === "sftp.favoriteLimit";
      toast(t(atLimit ? "sftp.favoriteLimit" : "sftp.favoriteSaveFailed"), "error");
    } finally {
      setSaving(false);
    }
  };
  const items: MenuAction[] = removing
    ? [
        {
          label: t("sftp.backToFavorites"),
          icon: <ArrowLeft size={13} />,
          keepOpen: true,
          onSelect: () => setRemoving(false),
        },
        ...favorites.paths.map((target, index) => ({
          label: t("sftp.removeFavoriteDirectory", { path: target }),
          icon: <Trash2 size={13} />,
          separatorBefore: index === 0,
          disabled: saving,
          onSelect: () => void setSaved(target, false),
        })),
      ]
    : [
        {
          label: t(saved ? "sftp.unfavoriteCurrentDirectory" : "sftp.favoriteCurrentDirectory"),
          icon: <Star size={13} fill={saved ? "currentColor" : "none"} />,
          disabled: saving || !favorites.currentDirectoryAvailable || !isFavoriteDirectory(path),
          onSelect: () => void setSaved(path, !saved),
        },
        ...(favorites.paths.length
          ? [
              {
                label: t("sftp.removeFavoriteDirectories"),
                icon: <Trash2 size={13} />,
                keepOpen: true,
                onSelect: () => setRemoving(true),
              },
              ...favorites.paths.map((target, index) => ({
                label: target,
                icon: <Folder size={13} />,
                separatorBefore: index === 0,
                onSelect: () => favorites.navigate(target),
              })),
            ]
          : [
              {
                label: t("sftp.noFavoriteDirectories"),
                separatorBefore: true,
                disabled: true,
                onSelect: () => undefined,
              },
            ]),
      ];
  return (
    <Menu
      label={t("sftp.directoryFavorites")}
      trigger={<Star size={13} fill={saved ? "currentColor" : "none"} />}
      className="sftp-path__action sftp-path__favorites-trigger"
      menuClassName="sftp-path__favorites-menu"
      onOpen={() => setRemoving(false)}
      items={items}
    />
  );
}
