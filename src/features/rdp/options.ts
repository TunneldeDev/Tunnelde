import type { DesktopHostOptions, RdpCursorMode } from "@/lib/api/desktopHosts";
import { isRdpCustomSize, normalizeRdpCustomSize, RDP_DEFAULT_CUSTOM_SIZE } from "./display";

export type { RdpCursorMode };

export type RdpConnectionOptions = Required<
  Pick<
    DesktopHostOptions,
    | "colorDepth"
    | "redirectPrinters"
    | "clipboardSync"
    | "connectionSpeed"
    | "bitmapCache"
    | "desktopComposition"
    | "customWidth"
    | "customHeight"
    | "applicationShortcuts"
    | "cursorMode"
  >
>;

export const DEFAULT_RDP_OPTIONS: RdpConnectionOptions = {
  colorDepth: 32,
  redirectPrinters: false,
  clipboardSync: true,
  connectionSpeed: "broadband",
  bitmapCache: true,
  desktopComposition: false,
  customWidth: RDP_DEFAULT_CUSTOM_SIZE.width,
  customHeight: RDP_DEFAULT_CUSTOM_SIZE.height,
  applicationShortcuts: true,
  cursorMode: "remote",
};

export function normalizeRdpOptions(options: DesktopHostOptions): RdpConnectionOptions {
  const size = normalizeRdpCustomSize(options.customWidth, options.customHeight);
  return {
    colorDepth: options.colorDepth === 16 ? 16 : 32,
    redirectPrinters: options.redirectPrinters === true,
    clipboardSync: options.clipboardSync !== false,
    connectionSpeed:
      options.connectionSpeed === "modem" || options.connectionSpeed === "lan"
        ? options.connectionSpeed
        : "broadband",
    bitmapCache: options.bitmapCache !== false,
    desktopComposition: options.desktopComposition === true,
    customWidth: size.width,
    customHeight: size.height,
    applicationShortcuts: options.applicationShortcuts !== false,
    cursorMode: isRdpCursorMode(options.cursorMode) ? options.cursorMode : "remote",
  };
}

export function isRdpConnectionOptions(value: unknown): value is RdpConnectionOptions {
  if (!value || typeof value !== "object") return false;
  const options = value as Partial<RdpConnectionOptions>;
  return (
    (options.colorDepth === 16 || options.colorDepth === 32) &&
    typeof options.redirectPrinters === "boolean" &&
    typeof options.clipboardSync === "boolean" &&
    (options.connectionSpeed === "modem" ||
      options.connectionSpeed === "broadband" ||
      options.connectionSpeed === "lan") &&
    typeof options.bitmapCache === "boolean" &&
    typeof options.desktopComposition === "boolean" &&
    isRdpCustomSize(options.customWidth, options.customHeight) &&
    typeof options.applicationShortcuts === "boolean" &&
    isRdpCursorMode(options.cursorMode)
  );
}

function isRdpCursorMode(value: unknown): value is RdpCursorMode {
  return value === "remote" || value === "local" || value === "both";
}
