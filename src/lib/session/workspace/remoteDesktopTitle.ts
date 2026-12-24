// Presentation only. Keep draft strings and endpoint identity unchanged.
export function remoteDesktopTitle(target: { host: string; port: string | number }) {
  const bracketed = target.host.startsWith("[") && target.host.endsWith("]");
  const host = target.host.includes(":") && !bracketed ? `[${target.host}]` : target.host;
  return `${host}:${target.port}`;
}
