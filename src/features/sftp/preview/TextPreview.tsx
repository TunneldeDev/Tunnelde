import { usePreviewSyntaxSource } from "./previewSyntax";
import { useEffect } from "react";
import type { PreviewReadSource } from "./readSource";
import { usePreviewReadSource } from "./usePreviewReadSource";
import { PreviewRenderer } from "./PreviewRenderer";
import { previewRenderRead } from "./renderRead";
import type { PreviewFile } from "@/store/files/filePreview";

export function TextPreview({
  file,
  source,
  onReady,
  onError,
}: {
  file: PreviewFile;
  source: PreviewReadSource;
  onReady?: () => void;
  onError?: () => void;
}) {
  const syntax = usePreviewSyntaxSource(file, source);
  const result = usePreviewReadSource(source);
  useEffect(() => {
    if (result.status === "error") onError?.();
  }, [result, onError]);
  return (
    <PreviewRenderer
      file={file}
      syntax={syntax}
      renderer={/\.(md|markdown)$/i.test(file.path) ? "markdown" : "text"}
      read={previewRenderRead(result)}
      onReady={onReady}
    />
  );
}

export { TextContent } from "./TextContent";
