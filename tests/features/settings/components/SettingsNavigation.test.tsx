import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { SettingsNavigation } from "@/features/settings/components/SettingsNavigation";
import type { SettingsNavigationNode } from "@/features/settings/data/navigationTree";

const entry = (id: string, children?: SettingsNavigationNode[]): SettingsNavigationNode => ({
  id,
  label: id,
  onSelect: vi.fn(),
  children,
});
const nodes = [entry("plugins", [entry("providers", [entry("mounts", [entry("terminal")])])])];

describe("settings navigation structural depth", () => {
  it("prunes every depth to mounted focus targets and highlights the closest ancestor", () => {
    for (const [depth, count, current] of [
      ["1", 1, "plugins"],
      ["2", 2, "providers"],
      ["3", 3, "mounts"],
      ["full", 4, "terminal"],
    ] as const) {
      const { container, unmount } = render(
        <SettingsNavigation nodes={nodes} activeId="terminal" depth={depth} />,
      );
      expect(screen.getAllByRole("button")).toHaveLength(count);
      expect(container.querySelectorAll("button")).toHaveLength(count);
      expect(container.querySelectorAll("[aria-current]")).toHaveLength(1);
      expect(screen.getByRole("button", { name: current }).hasAttribute("aria-current")).toBe(true);
      if (depth !== "full")
        expect(screen.queryByRole("button", { name: "terminal", hidden: true })).toBeNull();
      unmount();
    }
  });
});
