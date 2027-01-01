// Shared with the proxy and the browser, so no Node.js modules here

/** Octets of an IPv4 address or the eight groups of an IPv6 address; null for anything else. */
function parseIp(ip: string): number[] | null {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    const octets = ip.split('.').map(Number);
    return octets.every((n) => n <= 255) ? octets : null;
  }
  if (!ip.includes(':') || !URL.canParse(`http://[${ip}]`)) return null;
  // The URL parser turns every spelling, including ::ffff:127.0.0.1, into lowercase hex groups
  const [head, tail] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split('::');
  const groups = (part?: string) => (part ? part.split(':').map((g) => parseInt(g, 16)) : []);
  const [start, end] = [groups(head), groups(tail)];
  return tail === undefined ? start : [...start, ...Array(8 - start.length - end.length).fill(0), ...end];
}

const embedded = (high: number, low: number) => isPublicIPv4([high >> 8, high & 255, low >> 8, low & 255]);

function isPublicIPv4([a, b]: number[]): boolean {
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT, also used by Tailscale
    (a === 169 && b === 254) || // link-local, including cloud metadata services
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224 // multicast, reserved, broadcast
  );
}

function isPublicIPv6(g: number[]): boolean {
  // ::, ::1, and IPv4 addresses written as IPv6 (::a.b.c.d and ::ffff:a.b.c.d)
  if (g.slice(0, 5).every((n) => n === 0) && (g[5] === 0 || g[5] === 0xffff)) return false;
  if ((g[0] & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((g[0] & 0xff80) === 0xfe80) return false; // fe80::/10 link-local and fec0::/10 site-local
  if (g[0] >= 0xff00) return false; // multicast
  if (g[0] === 0x64 && g[1] === 0xff9b) return embedded(g[6], g[7]); // NAT64
  if (g[0] === 0x2002) return embedded(g[1], g[2]); // 6to4
  return true;
}

/** True for an address that other networks can reach. False for private ones and for text that is no address. */
export function isPublicIp(ip: string): boolean {
  const parts = parseIp(ip.trim());
  return !!parts && (parts.length === 4 ? isPublicIPv4(parts) : isPublicIPv6(parts));
}

export const isPrivateIp = (ip: string) => !!parseIp(ip.trim()) && !isPublicIp(ip);
