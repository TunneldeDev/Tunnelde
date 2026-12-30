import { useEffect, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { reportError } from "@/lib/diagnostics";
import { usePanelReadiness } from "./usePanelReadiness";

/** Cache only the renderer. Each mount owns its props, readiness and retry. */
export function deferredRenderer<P extends object>(load: () => Promise<ComponentType<P>>) {
  type State = { View: ComponentType<P>; error?: never } | { View?: never; error?: Error };
  let cached: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  function request() {
    return (pending ??= load().then(
      (View) => (cached = View),
      (error) => {
        pending = undefined;
        reportError("panels", "loadRenderer", error);
        throw error;
      },
    ));
  }
  return function DeferredRenderer({ panelKey, ...props }: P & { panelKey?: string }) {
    const [{ View, error }, setState] = useState<State>(() => (cached ? { View: cached } : {}));
    useEffect(() => {
      if (View || error) return;
      let active = true;
      void request().then(
        (View) => {
          if (active) setState({ View });
        },
        (cause) => {
          if (active) setState({ error: new Error("error.generic", { cause }) });
        },
      );
      return () => {
        active = false;
      };
    }, [View, error]);
    // Keep one binding through the first real commit so a staged window waits
    // for child fields (including the editor selection) to register.
    usePanelReadiness(panelKey ?? null, !!View, error);
    if (View) return <View {...(props as P)} />;
    return <LoadStatus retry={error ? () => setState({}) : undefined} />;
  };
}

function LoadStatus({ retry }: { retry?: () => void }) {
  const { t } = useTranslation();
  if (!retry) return <p role="status">{t("common.loading")}</p>;
  return (
    <div role="alert">
      {t("error.generic")}{" "}
      <Button size="sm" onClick={retry}>
        {t("common.retry")}
      </Button>
    </div>
  );
}
