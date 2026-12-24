declare module "@novnc/novnc" {
  import type { VncSocket } from "@/features/vnc/VncSocket";
  export default class RFB extends EventTarget {
    constructor(
      target: HTMLElement,
      channel: VncSocket,
      options?: {
        credentials?: { username?: string; password?: string; target?: string };
        shared?: boolean;
      },
    );
    viewOnly: boolean;
    focusOnClick: boolean;
    scaleViewport: boolean;
    resizeSession: boolean;
    clipViewport: boolean;
    qualityLevel: number;
    compressionLevel: number;
    disconnect(): void;
    focus(options?: FocusOptions): void;
    blur(): void;
    sendCredentials(credentials: { username?: string; password?: string; target?: string }): void;
    sendCtrlAltDel(): void;
    approveServer(): void;
  }
}
