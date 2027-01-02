import type { ReactNode } from "react";

export interface MenuAction {
  label: string;
  ariaLabel?: string;
  wrapLabel?: boolean;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  keepOpen?: boolean;
  separatorBefore?: boolean;
  description?: string;
  checked?: boolean;
  checkable?: "radio" | "checkbox";
  shortcut?: string;
  onSelect: () => void;
}
