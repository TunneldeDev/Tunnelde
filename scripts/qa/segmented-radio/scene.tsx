import "virtual:production-styles";
import "@/features/rdp/rdp.css";
import "@/i18n/i18n";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Segmented } from "@/components/ui/form/Segmented";
import { RdpDisplaySettings } from "@/features/rdp/RdpDisplaySettings";
import type { RdpDisplay } from "@/features/rdp/display";

function Scene() {
  const scroll = new URLSearchParams(window.location.search).has("scroll");
  const [value, setValue] = useState("rdp");
  const [disabled, setDisabled] = useState(false);
  const [submissions, setSubmissions] = useState(0);
  const [display, setDisplay] = useState<RdpDisplay>("window");
  const [width, setWidth] = useState(1600);
  const [height, setHeight] = useState(900);
  return (
    <main style={{ padding: 16, display: "grid", gap: 24 }}>
      <form
        aria-label="Protocol form"
        style={{ display: "grid", gap: 16 }}
        onSubmit={(event) => {
          event.preventDefault();
          setSubmissions((count) => count + 1);
        }}
      >
        <input aria-label="Before protocol" />
        <fieldset disabled={disabled}>
          <legend>Protocol</legend>
          <Segmented
            label="Protocol"
            value={value}
            options={[
              { value: "ssh", label: "SSH" },
              { value: "rdp", label: "RDP" },
              { value: "vnc", label: "VNC" },
            ]}
            onChange={setValue}
          />
        </fieldset>
        <input aria-label="After protocol" />
        <button type="submit">Submit protocol</button>
        <output aria-label="Submissions">{submissions}</output>
        <label>
          <input
            type="checkbox"
            checked={disabled}
            onChange={(event) => setDisabled(event.target.checked)}
          />
          Disable protocol
        </label>
      </form>
      <form
        aria-label="RDP form"
        style={{
          display: "grid",
          gap: 16,
          ...(scroll ? { display: "block", width: 180, height: 72, overflowY: "auto" } : {}),
        }}
      >
        <input aria-label="Before resolution" />
        <RdpDisplaySettings
          display={display}
          customWidth={width}
          customHeight={height}
          onDisplayChange={setDisplay}
          onCustomWidthChange={setWidth}
          onCustomHeightChange={setHeight}
        />
        <input aria-label="After resolution" />
      </form>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Scene />);
