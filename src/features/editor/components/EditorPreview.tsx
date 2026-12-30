import { ChevronDown, Code, Columns2, Eye } from "lucide-react";
import { useDeferredValue, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Menu } from "@/components/ui/overlay/Menu";
import { Tooltip } from "@/components/ui/overlay/Tooltip";
import { Resizer } from "@/components/layout/Resizer";
import { PluginMarkdown } from "@/features/plugins/views/components/PluginMarkdown";
import { usePanelViewState } from "@/lib/panels/state/viewState";
import "./EditorPreview.css";

export type EditorPreviewMode = "edit" | "preview" | "split";
export const isEditorPreviewMode = (value: unknown): value is EditorPreviewMode =>
  value === "edit" || value === "preview" || value === "split";

export function EditorPreviewControls({
  mode,
  onChange,
}: {
  mode: EditorPreviewMode;
  onChange(mode: EditorPreviewMode): void;
}) {
  const { t } = useTranslation();
  const modes = [
    ["edit", "editor.source", Code],
    ["preview", "editor.preview", Eye],
    ["split", "editor.previewSide", Columns2],
  ] as const;
  const [, currentLabel, CurrentIcon] = modes.find(([value]) => value === mode)!;
  return (
    <Tooltip content={`${t("editor.markdownView")} · ${t(currentLabel)}`}>
      {(descriptionId) => (
        <Menu
          label={t("editor.markdownView")}
          descriptionId={descriptionId}
          trigger={
            <span className="editor-preview__menu-icon">
              <CurrentIcon size={13} aria-hidden="true" />
              <ChevronDown size={11} aria-hidden="true" />
            </span>
          }
          items={modes.map(([value, label, Icon]) => ({
            label: t(label),
            icon: <Icon size={13} />,
            checked: mode === value,
            checkable: "radio",
            onSelect: () => onChange(value),
          }))}
        />
      )}
    </Tooltip>
  );
}

/** Keep the editor mounted so switching presentation retains its selection and undo state. */
export function EditorPreview({
  mode,
  content,
  children,
}: {
  mode: EditorPreviewMode;
  content: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const source = useDeferredValue(content);
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [ratio, setRatio] = usePanelViewState(
    "editor.previewRatio",
    0.5,
    (value): value is number => typeof value === "number" && value >= 0.2 && value <= 0.8,
  );
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    container.current?.style.setProperty("--editor-source-width", `${ratio * 100}%`);
  }, [ratio, width, mode]);
  return (
    <div className={`editor-preview editor-preview--${mode}`} ref={container}>
      <div className="editor-preview__source" hidden={mode === "preview"}>
        {children}
      </div>
      {mode === "split" ? (
        <Resizer
          value={Math.round(width * ratio)}
          min={Math.round(width * 0.2)}
          max={Math.round(width * 0.8)}
          edge="right"
          label={t("editor.previewWidth")}
          onChange={(value) => {
            if (width)
              container.current?.style.setProperty(
                "--editor-source-width",
                `${(value / width) * 100}%`,
              );
          }}
          onCommit={(value) => {
            if (width) setRatio(Math.max(0.2, Math.min(0.8, value / width)));
          }}
        />
      ) : null}
      {mode !== "edit" ? (
        <section
          className="editor-preview__rendered"
          role="region"
          aria-label={t("editor.preview")}
          tabIndex={0}
          data-panel-scroll="editor.markdown"
        >
          <PluginMarkdown source={source} panelKey="editor.markdownReady" />
        </section>
      ) : null}
    </div>
  );
}
