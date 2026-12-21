import type { DesktopHostOptions, RdpCursorMode } from "@/lib/api/desktopHosts";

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
  customWidth: 1600,
  customHeight: 900,
  applicationShortcuts: true,
  cursorMode: "remote",
};

export function normalizeRdpOptions(options: DesktopHostOptions): RdpConnectionOptions {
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
    customWidth: validCustomWidth(options.customWidth) ? options.customWidth! : 1600,
    customHeight: validCustomHeight(options.customHeight) ? options.customHeight! : 900,
    applicationShortcuts: options.applicationShortcuts !== false,
    cursorMode: isRdpCursorMode(options.cursorMode) ? options.cursorMode : "remote",
  };
}

function validCustomWidth(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 640 && value <= 7680;
}
function validCustomHeight(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 480 && value <= 4320;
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
    validCustomWidth(options.customWidth) &&
    validCustomHeight(options.customHeight) &&
    typeof options.applicationShortcuts === "boolean"
    && isRdpCursorMode(options.cursorMode)
  );
}

function isRdpCursorMode(value: unknown): value is RdpCursorMode {
  return value === "remote" || value === "local" || value === "both";
}
