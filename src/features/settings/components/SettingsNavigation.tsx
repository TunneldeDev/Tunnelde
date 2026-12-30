import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/text/format";
import type { Settings } from "@/lib/api/types";
import {
  pruneSettingsNavigation,
  visibleSettingsNavigationId,
  type SettingsNavigationNode,
} from "../data/navigationTree";

export function SettingsNavigation({
  nodes,
  activeId,
  depth,
}: {
  nodes: SettingsNavigationNode[];
  activeId: string | null;
  depth: Settings["settingsNavigationDepth"];
}) {
  const { t } = useTranslation();
  const currentId = visibleSettingsNavigationId(nodes, activeId, depth);
  const render = (entries: SettingsNavigationNode[], level: number) =>
    entries.map((node) => (
      <Fragment key={node.id}>
        <button
          type="button"
          className={cn(
            "settings__nav-item",
            level > 1 && "settings__nav-item--child",
            node.id === currentId && "is-active",
          )}
          aria-current={node.id === currentId ? (level === 1 ? "page" : "location") : undefined}
          aria-controls={node.controls}
          data-navigation-level={level}
          data-settings-destination={node.id}
          onClick={node.onSelect}
        >
          {node.label}
        </button>
        {node.children?.length ? (
          <div className={cn("settings__nav-group", node.childrenClassName)}>
            {render(node.children, level + 1)}
          </div>
        ) : null}
      </Fragment>
    ));
  return (
    <nav className="settings__nav" aria-label={t("settings.title")}>
      {render(pruneSettingsNavigation(nodes, depth), 1)}
    </nav>
  );
}
