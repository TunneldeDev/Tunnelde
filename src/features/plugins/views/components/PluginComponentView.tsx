import { NativePluginPanel } from "@/components/layout/panels/NativePluginPanel";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { Component, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { frontendRuntime } from "@/lib/extensions/frontendRuntime";
import { PluginRuntimeView } from "@/lib/extensions/runtime/views/PluginRuntimeView";
import { presentError } from "@/lib/api/errors";
import { reportError } from "@/lib/diagnostics";
import { usePlugins } from "@/store/plugins";
import { usePluginSecurity } from "@/store/plugins/pluginSecurity";
import { PluginRestrictedAction } from "../../components/PluginSecuritySection";
import type { FrontendViewProps } from "@/lib/extensions/contracts/frontend/views";

class ViewBoundary extends Component<
  { children: ReactNode; pluginId: string; fallback: (error: Error) => ReactNode },
  { error: Error | null }
> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error) {
    reportError(`plugins.${this.props.pluginId}.frontend`, "render", error);
  }
  override render() {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children;
  }
}

export function PluginComponentView({
  pluginId,
  viewId,
  visible = true,
  hostDetails,
}: {
  pluginId: string;
  viewId: string;
  visible?: boolean;
  hostDetails?: FrontendViewProps["hostDetails"];
}) {
  const { t } = useTranslation();
  const plugin = usePlugins((state) => state.items.find((item) => item.id === pluginId));
  const restricted = usePluginSecurity((state) => state.state.restricted);
  useSyncExternalStore(frontendRuntime.subscribe, frontendRuntime.revision);
  const token = frontendRuntime.token(pluginId);
  const nativeAvailable = usePanelWindows((state) => state.available);
  const nativeFactory =
    nativeAvailable &&
    !!(
      frontendRuntime.factoryOwner(pluginId, viewId, plugin?.fingerprint) ??
      frontendRuntime.legacyOwner(pluginId, viewId, plugin?.fingerprint)
    );
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let cancelled = false;
    const requestedToken = token;
    if (!plugin || restricted || error || plugin.status !== "running") return;
    void frontendRuntime
      .ensure(plugin)
      .then(() => {
        if (!frontendRuntime.view(pluginId, viewId))
          throw new Error("plugin.frontend.viewUnavailable");
      })
      .catch((cause) => {
        if (cancelled) return;
        const current = usePlugins
          .getState()
          .items.find((item) => item.id === pluginId);
        // A stopped/replaced runtime may reject after its replacement has
        // already become current. Never latch that stale lifecycle failure on
        // the new view; the token subscription will run ensure again.
        if (
          current?.runtimeId !== plugin.runtimeId ||
          current?.fingerprint !== plugin.fingerprint ||
          frontendRuntime.token(pluginId) !== requestedToken
        )
          return;
        setError(cause);
      });
    return () => {
      cancelled = true;
    };
  }, [plugin, pluginId, viewId, restricted, token, error]);
  const View = frontendRuntime.view(pluginId, viewId);
  const retry = (
    <Button
      onClick={() => {
        setError(null);
        frontendRuntime.stop(pluginId);
        void usePlugins.getState().start(pluginId);
      }}
    >
      {t("pluginView.refresh")}
    </Button>
  );
  const fallback = (cause: unknown) => (
    <div role="alert" className="panel__error">
      {presentError(cause)}
      {retry}
    </div>
  );
  return (
    <div className="plugin-view plugin-view--component">
      {restricted ? (
        <PluginRestrictedAction />
      ) : error ? (
        fallback(error)
      ) : nativeFactory ? (
        <NativePluginPanel panelId={`plugin:${pluginId}:${viewId}`} visible={visible} />
      ) : View ? (
        <ViewBoundary
          key={`${pluginId}:${viewId}:${token ?? "none"}`}
          pluginId={pluginId}
          fallback={fallback}
        >
          <PluginRuntimeView
            View={View}
            viewProps={{ pluginId, viewId, visible, hostDetails }}
            token={token}
            fingerprint={plugin?.fingerprint}
            onFailure={setError}
          />
        </ViewBoundary>
      ) : (
        <p role="status">
          {t(plugin?.status === "running" ? "common.loading" : "pluginView.empty")}
        </p>
      )}
      {!restricted && !error && !View && retry}
    </div>
  );
}
