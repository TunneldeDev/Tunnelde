import type { ReactNode } from "react";

export interface MenuAction {
  label: string;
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
