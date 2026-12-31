import { X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { IconButton } from "@/components/ui/form/Button";
import { cn } from "@/lib/text/format";
import { HelpHint, HelpPresentationProvider } from "../form/HelpHint";
import { tabbableElements } from "./tabbableElements";
import { FullscreenPortal } from "./FullscreenPortal";

interface DialogProps {
  open: boolean;
  title: string;
  help?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  className?: string;
  /** Optional anchored presentation. */
  backdrop?: ReactNode;
  backdropClassName?: string;
  style?: CSSProperties;
  dismissible?: boolean;
  dismissOnBackdrop?: boolean;
  /** An anchored guide can expose a control outside the dialog to the same Tab cycle. */
  additionalTabStops?: () => HTMLElement[];
}

export function Dialog(props: DialogProps) {
  return props.open ? <DialogContent {...props} /> : null;
}

function DialogContent({
  open,
  title,
  help,
  closeLabel,
  onClose,
  children,
  footer,
  width = 420,
  className,
  backdrop,
  backdropClassName,
  style,
  dismissible = true,
  dismissOnBackdrop = true,
  additionalTabStops,
}: DialogProps) {
  const panel = useRef<HTMLElement>(null);
  // Capture before descendant autoFocus runs during the DOM commit.
  const [previous] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setTimeout(() => {
      const current = panel.current;
      const dialogs = document.querySelectorAll(".td-dialog");
      if (dialogs[dialogs.length - 1] !== current) return;
      if (current && !current.contains(document.activeElement)) {
        const nodes = tabbableElements(current);
        (
          nodes.find((node) => node.hasAttribute("autofocus")) ??
          nodes.find((node) => node.matches("input, textarea")) ??
          nodes.find((node) =>
            node.matches(".td-dialog__foot .td-btn--primary, .td-dialog__foot .td-btn--danger"),
          ) ??
          nodes.find((node) => !node.closest(".td-dialog__head")) ??
          nodes[0] ??
          current
        ).focus();
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open, previous]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const dialogs = document.querySelectorAll(".td-dialog");
      if (dialogs[dialogs.length - 1] !== panel.current) return;
      if (additionalTabStops && document.querySelector(".td-palette, .td-menu, .context-menu"))
        return;
      if (event.key === "Escape") {
        if (event.defaultPrevented || event.isComposing || !panel.current) return;
        const controlledPopup = Array.from(
          panel.current.querySelectorAll<HTMLElement>('[aria-expanded="true"][aria-controls]'),
        ).some(
          (element) =>
            element.contains(document.activeElement) &&
            element
              .getAttribute("aria-controls")
              ?.split(/\s+/)
              .some((id) => !!document.getElementById(id)),
        );
        if (
          controlledPopup ||
          (panel.current.contains(document.activeElement) &&
            document.querySelector(".td-menu, .context-menu"))
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (dismissible) onClose();
        return;
      }
      if (event.key !== "Tab" || event.defaultPrevented || !panel.current) {
        return;
      }
      const nodes = tabbableElements(panel.current);
      if (additionalTabStops) {
        const cycle = [...nodes, ...additionalTabStops()];
        const index = cycle.indexOf(document.activeElement as HTMLElement);
        const next = event.shiftKey
          ? (cycle[index - 1] ?? cycle.at(-1))
          : (cycle[index + 1] ?? cycle[0]);
        event.preventDefault();
        (next ?? panel.current).focus();
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (!first || !last) {
        event.preventDefault();
        panel.current.focus();
        return;
      }
      const outside = !panel.current.contains(document.activeElement);
      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === panel.current || outside)
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || document.activeElement === panel.current || outside)
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, dismissible, additionalTabStops]);

  if (!open) {
    return null;
  }

  return (
    <FullscreenPortal>
      <div
        className={cn("td-backdrop", backdropClassName)}
        style={backdrop ? { background: "transparent" } : undefined}
        onMouseDown={(event) => {
          if (dismissible && dismissOnBackdrop && event.target === event.currentTarget) {
            onClose();
          }
        }}
      >
        {backdrop}
        <section
          ref={panel}
          tabIndex={-1}
          className={cn("td-dialog", className)}
          role="dialog"
          aria-modal={additionalTabStops ? undefined : true}
          aria-label={title}
          style={{ width, ...style }}
        >
          <header className="td-dialog__head">
            <div className="td-help-label">
              <h2 className="td-dialog__title">{title}</h2>
              {help ? <HelpHint label={title}>{help}</HelpHint> : null}
            </div>
            <IconButton label={closeLabel} size="sm" disabled={!dismissible} onClick={onClose}>
              <X size={14} />
            </IconButton>
          </header>
          <HelpPresentationProvider value="tooltip">
            <div className="td-dialog__body">{children}</div>
          </HelpPresentationProvider>
          {footer ? <footer className="td-dialog__foot">{footer}</footer> : null}
        </section>
      </div>
    </FullscreenPortal>
  );
}
