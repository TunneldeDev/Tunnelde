import type { RdpConnectionOptions } from "./options";

/** Display, cursor and keyboard handling are applied by the live surface. */
export function rdpSettingsRequireReconnect(
  previous: RdpConnectionOptions,
  next: RdpConnectionOptions,
) {
  return (
    previous.colorDepth !== next.colorDepth ||
    previous.connectionSpeed !== next.connectionSpeed ||
    previous.bitmapCache !== next.bitmapCache ||
    previous.desktopComposition !== next.desktopComposition ||
    previous.redirectPrinters !== next.redirectPrinters ||
    previous.clipboardSync !== next.clipboardSync
  );
}
