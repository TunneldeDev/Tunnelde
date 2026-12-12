import { Copy } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Textarea } from "@/components/ui/form/Field";
import type { PluginOutput } from "@/store/plugins";
import "@/features/plugins/pluginTools.css";

export function PluginCommandResultView({
  result,
  onClear,
  onCopy,
}: {
  result: PluginOutput;
  onClear: () => void;
  onCopy: (text: string) => void | Promise<unknown>;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section className={`plugin-tool__result${result.error ? " is-error" : ""}`}>
      <div className="plugin-tool__result-head">
        <label htmlFor={id}>{result.title || t("pluginView.result")}</label>
        <Button
          variant="ghost"
          size="sm"
          leading={<Copy size={13} />}
          disabled={!result.text}
          onClick={() => void onCopy(result.text)}
        >
          {t("pluginView.copyResult")}
        </Button>
        <Button variant="ghost" size="sm" onClick={onClear}>
          {t("pluginView.clearResult")}
        </Button>
      </div>
      <Textarea
        id={id}
        className="td-code-editor"
        readOnly
        value={result.text}
        rows={12}
        spellCheck={false}
        aria-invalid={result.error || undefined}
      />
      {result.error && (
        <span role="alert" className="plugin-tool__announcement">
          {result.text}
        </span>
      )}
    </section>
  );
}
