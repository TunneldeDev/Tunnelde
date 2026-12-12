import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { frontendRuntime } from "../../frontendRuntime";

/** Presentation isolation only: trusted plugin JavaScript still shares the host realm. */
export function ShadowPluginView({
  pluginId,
  styles,
  isolated,
  children,
}: {
  pluginId: string;
  styles: string[];
  isolated: boolean;
  children: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  useEffect(() => {
    const element = host.current;
    if (!isolated || !element) return;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    const base = document.createElement("style");
    base.textContent =
      ":host{display:block;width:100%;height:100%;min-width:0;min-height:0;color:inherit;font:inherit} .plugin-view-root{box-sizing:border-box;width:100%;min-height:100%;color:inherit;font:inherit}";
    shadow.append(base);
    const links = styles.map((path) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = frontendRuntime.assetUrl(pluginId, path);
      shadow.append(link);
      return link;
    });
    setRoot(shadow);
    return () => {
      setRoot(null);
      base.remove();
      links.forEach((link) => link.remove());
    };
  }, [isolated, pluginId, styles]);

  if (!isolated) return <>{children}</>;
  return (
    <div ref={host} className="plugin-view-shadow-host">
      {root ? createPortal(<div className="plugin-view-root">{children}</div>, root) : null}
    </div>
  );
}
