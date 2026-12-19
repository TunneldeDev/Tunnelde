export const defaultPorts = { ssh: "22", vnc: "5900", telnet: "23", rdp: "3389" };

export function validHost(host: string) {
  if (!host || host.length > 253 || /[^a-zA-Z0-9.:-]/.test(host)) return false;
  if (host.includes(":")) {
    try {
      // Only a bare IPv6 literal can parse inside the fixed brackets.
      return new URL(`http://[${host}]/`).hostname.startsWith("[");
    } catch {
      return false;
    }
  }
  const parts = host.split(".");
  if (parts.every((part) => /^(?:[0-9]+|0x[a-f0-9]*)$/i.test(part))) {
    return (
      parts.length === 4 && parts.every((p) => /^(?:0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255)
    );
  }
  return parts.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
}

export function validPort(port: string) {
  return /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535;
}
